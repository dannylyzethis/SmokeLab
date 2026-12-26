use super::*;
use crate::model::decimal;
use chrono::DateTime;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Start {
    label: String,
    version_id: Option<i64>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Update {
    status: Option<String>,
    rating: Option<i64>,
    summary: Option<String>,
    taste: Option<String>,
    texture: Option<String>,
    changes: Option<String>,
    improvements: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewPhase {
    name: String,
    target_at: Option<String>,
    notes: Option<String>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PhasePatch {
    state: Option<String>,
    target_at: Option<String>,
    notes: Option<String>,
}

fn parse<T: serde::de::DeserializeOwned>(body: Value) -> Result<T> {
    serde_json::from_value(body)
        .map_err(|_| Error::Invalid("Check the required fields and data types"))
}
fn timestamp(value: &Option<String>) -> Result<()> {
    if let Some(value) = value
        && (!value.contains('T')
            || !DateTime::parse_from_rfc3339(value)
                .is_ok_and(|t| t.offset().local_minus_utc() == 0))
    {
        return Err(Error::Invalid(
            "Use a UTC timestamp such as 2026-12-15T18:30:00Z",
        ));
    }
    Ok(())
}

pub(super) async fn apply(db: &mut SqliteConnection, action: Action, body: Value) -> Result<i64> {
    let id = match action {
        Action::Start => return start(db, parse(body)?).await,
        Action::Update(id)
        | Action::Event(id)
        | Action::Ingredient(id)
        | Action::Phase(id)
        | Action::UpdatePhase(id, _) => id,
    };
    let (status, ended): (String, bool) =
        query_as("SELECT status,ended_at IS NOT NULL FROM batches WHERE id=?")
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
    if status != "active" && !matches!(action, Action::Update(_)) {
        return Err(Error::Conflict(
            "Only active batches accept new log entries and phases",
        ));
    }
    match action {
        Action::Start => unreachable!(),
        Action::Update(_) => update(db, id, &status, ended, body).await?,
        Action::Ingredient(_) => ingredient(db, id, parse(body)?).await?,
        Action::Event(_) => event(db, id, parse(body)?).await?,
        Action::Phase(_) => phase(db, id, parse(body)?).await?,
        Action::UpdatePhase(_, pid) => patch_phase(db, id, pid, body).await?,
    }
    Ok(id)
}
async fn start(db: &mut SqliteConnection, s: Start) -> Result<i64> {
    if s.label.trim().is_empty() {
        return Err(Error::Invalid("Batch label is required"));
    }
    if let Some(v) = s.version_id {
        if v <= 0 {
            return Err(Error::Invalid("Invalid recipe version ID"));
        }
        query("SELECT id FROM recipe_versions WHERE id=?")
            .bind(v)
            .fetch_one(&mut *db)
            .await?;
    }
    Ok(query("INSERT INTO batches(label,version_id) VALUES (?,?)")
        .bind(s.label)
        .bind(s.version_id)
        .execute(db)
        .await?
        .last_insert_rowid())
}
async fn update(
    db: &mut SqliteConnection,
    id: i64,
    status: &str,
    ended: bool,
    body: Value,
) -> Result<()> {
    let clear_rating = body.get("rating") == Some(&Value::Null);
    if body.as_object().is_some_and(|m| m.is_empty()) {
        return Err(Error::Invalid("Specify a batch change"));
    }
    let p: Update = parse(body)?;
    if p.rating.is_some_and(|r| !(1..=10).contains(&r)) {
        return Err(Error::Invalid("Rating must be between 1 and 10"));
    }
    let next = p.status.as_deref().unwrap_or(status);
    match next {
        "archived" => (),
        "active" if !ended => (),
        "completed" if status == "active" || ended => (),
        "active" | "completed" => return Err(Error::Conflict("Invalid batch transition")),
        _ => return Err(Error::Invalid("Invalid batch status")),
    }
    query(
        "UPDATE batches SET status=?1,ended_at=CASE WHEN ?1='completed' THEN
        coalesce(ended_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE ended_at END,
        rating=CASE WHEN ?2 THEN NULL ELSE coalesce(?3,rating) END,summary=coalesce(?4,summary),
        taste=coalesce(?5,taste),texture=coalesce(?6,texture),changes=coalesce(?7,changes),
        improvements=coalesce(?8,improvements) WHERE id=?9",
    )
    .bind(next)
    .bind(clear_rating)
    .bind(p.rating)
    .bind(p.summary)
    .bind(p.taste)
    .bind(p.texture)
    .bind(p.changes)
    .bind(p.improvements)
    .bind(id)
    .execute(db)
    .await?;
    Ok(())
}

async fn ingredient(db: &mut SqliteConnection, id: i64, i: Actual) -> Result<()> {
    if i.name.trim().is_empty() {
        return Err(Error::Invalid("Ingredient name is required"));
    }
    if i.amount.as_deref().is_some_and(|v| !decimal(v, false)) {
        return Err(Error::Invalid(
            "Use a positive decimal amount or enter a free-form amount",
        ));
    }
    if let Some(pid)=i.planned_ingredient_id && !query_scalar::<_,bool>("SELECT EXISTS(SELECT 1 FROM recipe_ingredients i JOIN batches b ON i.version_id=b.version_id WHERE b.id=? AND i.id=?)")
        .bind(id).bind(pid).fetch_one(&mut *db).await? {
        return Err(Error::Invalid("Ingredient must belong to the planned version"))
    }
    let key = i.name.trim().to_lowercase();
    query("INSERT INTO ingredients(name,lookup_name) VALUES (?,?) ON CONFLICT(lookup_name) DO NOTHING")
        .bind(&i.name).bind(&key).execute(&mut *db).await?;
    query("INSERT INTO batch_ingredients(batch_id,ingredient_id,planned_ingredient_id,name,amount,amount_text,unit,note)
        SELECT ?,id,?,?,?,?,?,? FROM ingredients WHERE lookup_name=?")
        .bind(id).bind(i.planned_ingredient_id).bind(i.name).bind(i.amount).bind(i.amount_text)
        .bind(i.unit).bind(i.note).bind(key).execute(db).await?;
    Ok(())
}

async fn event(db: &mut SqliteConnection, id: i64, e: Event) -> Result<()> {
    timestamp(&e.occurred_at)?;
    if e.text.trim().is_empty() {
        return Err(Error::Invalid("Event text is required"));
    }
    if !matches!(
        e.event_type.as_str(),
        "note" | "measurement" | "action" | "equipment" | "correction"
    ) {
        return Err(Error::Invalid("Invalid event type"));
    }
    match (&e.value, &e.unit) {
        (None, None) if e.event_type != "measurement" => (),
        (Some(v), Some(u))
            if decimal(v, true)
                && !u.trim().is_empty()
                && matches!(e.event_type.as_str(), "measurement" | "correction") =>
        {
            ()
        }
        _ => {
            return Err(Error::Invalid(
                "A measurement needs a decimal value and unit",
            ));
        }
    }
    if (e.event_type == "correction") != e.supersedes_event_id.is_some() {
        return Err(Error::Invalid(
            "A correction must reference the event being corrected",
        ));
    }
    if let Some(previous) = e.supersedes_event_id {
        if previous <= 0 {
            return Err(Error::Invalid("Invalid event ID"));
        }
        query("SELECT id FROM batch_events WHERE batch_id=? AND id=?")
            .bind(id)
            .bind(previous)
            .fetch_one(&mut *db)
            .await?;
        if query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT 1 FROM batch_events WHERE supersedes_event_id=?)",
        )
        .bind(previous)
        .fetch_one(&mut *db)
        .await?
        {
            return Err(Error::Conflict(
                "Already corrected. Correct the latest entry instead.",
            ));
        }
    }
    if let Some(pid) = e.phase_id {
        if pid <= 0 {
            return Err(Error::Invalid("Invalid phase ID"));
        }
        query("SELECT id FROM batch_phases WHERE batch_id=? AND id=?")
            .bind(id)
            .bind(pid)
            .fetch_one(&mut *db)
            .await?;
    }
    query("INSERT INTO batch_events(batch_id,event_type,text,value,unit,occurred_at,phase_id,supersedes_event_id)
        VALUES (?,?,?,?,?,?,?,?)")
        .bind(id).bind(e.event_type).bind(e.text).bind(e.value).bind(e.unit)
        .bind(e.occurred_at).bind(e.phase_id).bind(e.supersedes_event_id).execute(db).await?;
    Ok(())
}

async fn phase(db: &mut SqliteConnection, id: i64, p: NewPhase) -> Result<()> {
    timestamp(&p.target_at)?;
    if p.name.trim().is_empty() {
        return Err(Error::Invalid("Phase name is required"));
    }
    query(
        "INSERT INTO batch_phases(batch_id,position,name,target_at,notes)
        SELECT ?1,coalesce(max(position),0)+1,?2,?3,?4 FROM batch_phases WHERE batch_id=?1",
    )
    .bind(id)
    .bind(p.name)
    .bind(p.target_at)
    .bind(p.notes)
    .execute(db)
    .await?;
    Ok(())
}
async fn patch_phase(db: &mut SqliteConnection, id: i64, pid: i64, body: Value) -> Result<()> {
    let set_target = body.get("target_at").is_some();
    let set_notes = body.get("notes").is_some();
    let p: PhasePatch = parse(body)?;
    timestamp(&p.target_at)?;
    if !set_target && !set_notes && p.state.is_none() {
        return Err(Error::Invalid("Specify a phase change"));
    }
    let current: String = query_scalar("SELECT state FROM batch_phases WHERE batch_id=? AND id=?")
        .bind(id)
        .bind(pid)
        .fetch_one(&mut *db)
        .await?;
    let next = p.state.as_deref().unwrap_or(&current);
    match (current.as_str(), next) {
        (a, b) if a == b => (),
        ("pending", "active") | ("active", "completed") => (),
        (_, "pending" | "active" | "completed") => {
            return Err(Error::Conflict(
                "Start a pending phase, then finish the active phase",
            ));
        }
        _ => return Err(Error::Invalid("Invalid phase state")),
    }
    query("UPDATE batch_phases SET state=?1,
        started_at=CASE WHEN ?1='active' THEN coalesce(started_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE started_at END,
        ended_at=CASE WHEN ?1='completed' THEN coalesce(ended_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) ELSE ended_at END,
        target_at=CASE WHEN ?2 THEN ?3 ELSE target_at END,
        notes=CASE WHEN ?4 THEN ?5 ELSE notes END WHERE id=?6")
        .bind(next).bind(set_target).bind(p.target_at).bind(set_notes).bind(p.notes).bind(pid).execute(db).await?;
    Ok(())
}
