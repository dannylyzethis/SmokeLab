use super::*;
use serde_json::json;
use std::collections::HashMap;

pub(super) async fn promote(State(pool): Db, Path(id): Path<String>) -> Result<Json<Value>> {
    let id = positive(id)?;
    let mut tx = pool.begin().await?;
    let batch = load(&mut tx, id).await?;
    let s = batch.snapshot.summary;
    let category: i64 = query_scalar(
        "SELECT coalesce(
        (SELECT snapshot_category_id FROM recipe_versions WHERE id=?),
        (SELECT id FROM categories WHERE name='Other'))",
    )
    .bind(s.version_id)
    .fetch_one(&mut *tx)
    .await?;
    let flags:Vec<(i64,bool)>=query_as("SELECT a.id,p.safety_critical FROM batch_ingredients a JOIN recipe_ingredients p ON p.id=a.planned_ingredient_id WHERE a.batch_id=?")
        .bind(id).fetch_all(&mut *tx).await?;
    tx.commit().await?;
    let flags: HashMap<_, _> = flags.into_iter().collect();
    let ingredients: Vec<_> = batch
        .ingredients
        .into_iter()
        .map(|entry| {
            let i = entry.data;
            json!({"name":i.name,"amount":i.amount,"amount_text":i.amount_text,"unit":i.unit,
            "note":i.note,"safety_critical":flags.get(&entry.id)})
        })
        .collect();
    // Follow each correction chain in the position of the original action.
    let corrections: HashMap<_, _> = batch
        .events
        .iter()
        .filter_map(|e| e.data.supersedes_event_id.map(|id| (id, e)))
        .collect();
    let mut steps = Vec::new();
    let mut equipment = Vec::new();
    let mut notes = Vec::new();
    for original in &batch.events {
        if original.data.supersedes_event_id.is_some() {
            continue;
        }
        let mut latest = original;
        while let Some(next) = corrections.get(&latest.id) {
            latest = next
        }
        let e = &latest.data;
        match original.data.event_type.as_str() {
            "action" => steps.push(json!({"instruction":e.text})),
            "equipment" => equipment.push(e.text.as_str()),
            _ => {
                let mut line = e.text.clone();
                if let (Some(v), Some(u)) = (&e.value, &e.unit) {
                    line.push_str(&format!(": {v} {u}"))
                }
                notes.push(line)
            }
        }
    }
    for phase in batch.snapshot.phases {
        if let Some(text) = phase.notes {
            notes.push(format!("{}: {text}", phase.name))
        }
    }
    for (label, value) in [
        ("Summary", s.summary),
        ("Taste", s.taste),
        ("Texture", s.texture),
        ("Changes", s.changes),
        ("Improvements", s.improvements),
    ] {
        if let Some(text) = value
            && !text.is_empty()
        {
            notes.push(format!("{label}: {text}"))
        }
    }
    Ok(Json(
        json!({"title":s.label,"category_id":category,"ingredients":ingredients,
        "steps":steps,"equipment":equipment.join("\n"),"notes":notes.join("\n"),
        "source":format!("SmokeLab batch #{id}")}),
    ))
}
