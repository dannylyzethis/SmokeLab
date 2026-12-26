mod draft;
mod write;
use crate::{Body, Db, Error, Filters, Page, Result, positive};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, patch, post},
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, SqliteConnection, SqlitePool, query, query_as, query_scalar};

pub(super) fn routes() -> Router<SqlitePool> {
    Router::new()
        .route("/batches", get(list).post(start))
        .route("/batches/{id}", get(detail).patch(update))
        .route("/batches/{id}/ingredients", post(ingredient))
        .route("/batches/{id}/events", post(event))
        .route("/batches/{id}/phases", post(phase))
        .route("/batches/{id}/phases/{phase_id}", patch(update_phase))
        .route("/batches/{id}/recipe-draft", post(draft::promote))
}

#[derive(Serialize, Deserialize, FromRow)]
struct Summary {
    id: i64,
    label: String,
    version_id: Option<i64>,
    recipe_id: Option<i64>,
    status: String,
    started_at: String,
    ended_at: Option<String>,
    rating: Option<i64>,
    summary: Option<String>,
    taste: Option<String>,
    texture: Option<String>,
    changes: Option<String>,
    improvements: Option<String>,
}
#[derive(Serialize, Deserialize, FromRow)]
struct Phase {
    id: i64,
    name: String,
    position: i64,
    state: String,
    target_at: Option<String>,
    started_at: Option<String>,
    ended_at: Option<String>,
    notes: Option<String>,
}
#[derive(Serialize, Deserialize, FromRow)]
#[serde(deny_unknown_fields)]
struct Actual {
    name: String,
    amount: Option<String>,
    amount_text: Option<String>,
    unit: Option<String>,
    note: Option<String>,
    planned_ingredient_id: Option<i64>,
}
#[derive(Serialize, Deserialize, FromRow)]
#[serde(deny_unknown_fields)]
struct Event {
    event_type: String,
    text: String,
    value: Option<String>,
    unit: Option<String>,
    phase_id: Option<i64>,
    occurred_at: Option<String>,
    supersedes_event_id: Option<i64>,
}
#[derive(Serialize, FromRow)]
struct Entry<T> {
    id: i64,
    recorded_at: String,
    #[sqlx(flatten)]
    #[serde(flatten)]
    data: T,
}
#[derive(Serialize, Deserialize)]
struct Snapshot {
    #[serde(flatten)]
    summary: Summary,
    phases: Vec<Phase>,
}
#[derive(Serialize)]
struct Batch {
    #[serde(flatten)]
    snapshot: Snapshot,
    planned_ingredient_ids: Vec<i64>,
    ingredients: Vec<Entry<Actual>>,
    events: Vec<Entry<Event>>,
}
const SUMMARY: &str =
    "SELECT b.*,v.recipe_id FROM batches b LEFT JOIN recipe_versions v ON v.id=b.version_id";

async fn list(State(pool): Db, filters: Filters) -> Result<Json<Page<Summary>>> {
    let (f, mut page) = Page::new(filters)?;
    if !matches!(
        f.status.as_deref(),
        None | Some("active" | "completed" | "archived")
    ) {
        return Err(Error::Invalid("Invalid batch status"));
    }
    let mut tx = pool.begin().await?;
    page.total = query_scalar("SELECT count(*) FROM batches WHERE ?1 IS NULL OR status=?1")
        .bind(&f.status)
        .fetch_one(&mut *tx)
        .await?;
    page.items = query_as(&format!(
        "{SUMMARY} WHERE ?1 IS NULL OR b.status=?1 ORDER BY b.id DESC LIMIT ?2 OFFSET ?3"
    ))
    .bind(&f.status)
    .bind(page.page_size)
    .bind(page.offset())
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(page))
}

async fn assemble(
    db: &mut SqliteConnection,
    snapshot: Snapshot,
    last_ingredient: i64,
    last_event: i64,
) -> Result<Batch> {
    let id = snapshot.summary.id;
    let planned_ingredient_ids =
        query_scalar("SELECT id FROM recipe_ingredients WHERE version_id=? ORDER BY position")
            .bind(snapshot.summary.version_id)
            .fetch_all(&mut *db)
            .await?;
    let ingredients =
        query_as("SELECT * FROM batch_ingredients WHERE batch_id=? AND id<=? ORDER BY id")
            .bind(id)
            .bind(last_ingredient)
            .fetch_all(&mut *db)
            .await?;
    let events = query_as("SELECT * FROM batch_events WHERE batch_id=? AND id<=? ORDER BY id")
        .bind(id)
        .bind(last_event)
        .fetch_all(db)
        .await?;
    Ok(Batch {
        planned_ingredient_ids,
        snapshot,
        ingredients,
        events,
    })
}
async fn load(db: &mut SqliteConnection, id: i64) -> Result<Batch> {
    let summary = query_as(&format!("{SUMMARY} WHERE b.id=?"))
        .bind(id)
        .fetch_one(&mut *db)
        .await?;
    let phases = query_as("SELECT * FROM batch_phases WHERE batch_id=? ORDER BY position")
        .bind(id)
        .fetch_all(&mut *db)
        .await?;
    assemble(db, Snapshot { summary, phases }, i64::MAX, i64::MAX).await
}
async fn detail(State(pool): Db, Path(id): Path<String>) -> Result<Json<Batch>> {
    let mut tx = pool.begin().await?;
    let batch = load(&mut tx, positive(id)?).await?;
    tx.commit().await?;
    Ok(Json(batch))
}

#[derive(Serialize)]
enum Action {
    Start,
    Update(i64),
    Ingredient(i64),
    Event(i64),
    Phase(i64),
    UpdatePhase(i64, i64),
}
type Response = Result<(StatusCode, Json<Batch>)>;
async fn start(State(pool): Db, input: Body<Value>) -> Response {
    execute(pool, Action::Start, input?.0).await
}
async fn update(State(pool): Db, Path(id): Path<String>, input: Body<Value>) -> Response {
    execute(pool, Action::Update(positive(id)?), input?.0).await
}
async fn ingredient(State(pool): Db, Path(id): Path<String>, input: Body<Value>) -> Response {
    execute(pool, Action::Ingredient(positive(id)?), input?.0).await
}
async fn event(State(pool): Db, Path(id): Path<String>, input: Body<Value>) -> Response {
    execute(pool, Action::Event(positive(id)?), input?.0).await
}
async fn phase(State(pool): Db, Path(id): Path<String>, input: Body<Value>) -> Response {
    execute(pool, Action::Phase(positive(id)?), input?.0).await
}
async fn update_phase(
    State(pool): Db,
    Path((id, pid)): Path<(String, String)>,
    input: Body<Value>,
) -> Response {
    execute(
        pool,
        Action::UpdatePhase(positive(id)?, positive(pid)?),
        input?.0,
    )
    .await
}

async fn execute(pool: SqlitePool, action: Action, mut body: Value) -> Response {
    let status = match action {
        Action::Update(_) | Action::UpdatePhase(_, _) => StatusCode::OK,
        _ => StatusCode::CREATED,
    };
    let Some(Value::String(key)) = body
        .as_object_mut()
        .and_then(|map| map.remove("request_id"))
    else {
        return Err(Error::Invalid("A unique request_id is required"));
    };
    if key.trim().is_empty() {
        return Err(Error::Invalid("A unique request_id is required"));
    }
    let request = serde_json::to_string(&(&action, &body)).map_err(|_| Error::Internal)?;
    // Serialize competing writers before checking the key. A retry must work even
    // if its original batch is now finished or archived.
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let stored = query_as::<_, (String, String, i64, i64)>(
        "SELECT request,snapshot,last_ingredient,last_event FROM batch_requests WHERE request_id=?",
    )
    .bind(&key)
    .fetch_optional(&mut *tx)
    .await?;
    let batch = if let Some((prior, snapshot, ingredient, event)) = stored {
        if prior != request {
            return Err(Error::Conflict(
                "Request ID already used for a different action",
            ));
        }
        let state = serde_json::from_str(&snapshot).map_err(|_| Error::Internal)?;
        assemble(&mut tx, state, ingredient, event).await?
    } else {
        let id = write::apply(&mut tx, action, body).await?;
        let batch = load(&mut tx, id).await?;
        let state = serde_json::to_string(&batch.snapshot).map_err(|_| Error::Internal)?;
        query("INSERT INTO batch_requests(request_id,batch_id,request,snapshot,last_event,last_ingredient) VALUES (?,?,?,?,?,?)")
            .bind(key).bind(id).bind(request).bind(state)
            .bind(batch.events.last().map_or(0,|e|e.id)).bind(batch.ingredients.last().map_or(0,|i|i.id))
            .execute(&mut *tx).await?;
        batch
    };
    tx.commit().await?;
    Ok((status, Json(batch)))
}
