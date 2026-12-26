use crate::{Error, Result, model::*};
use sqlx::{SqliteConnection, SqlitePool, query, query_as, query_scalar};

pub async fn recipe(db: &mut SqliteConnection, id: i64) -> Result<Recipe> {
    Ok(query_as("SELECT * FROM current_recipes WHERE id=?")
        .bind(id)
        .fetch_one(db)
        .await?)
}

pub const VERSION_SELECT: &str =
    "SELECT *, snapshot_title AS title, snapshot_category_id AS category_id FROM recipe_versions";
pub async fn version(db: &mut SqliteConnection, id: i64, vid: i64) -> Result<Version> {
    let mut v = query_as::<_, Version>(&format!("{VERSION_SELECT} WHERE recipe_id=? AND id=?"))
        .bind(id)
        .bind(vid)
        .fetch_one(&mut *db)
        .await?;
    populate(db, &mut v).await?;
    Ok(v)
}
pub async fn populate(db: &mut SqliteConnection, v: &mut Version) -> Result<()> {
    v.draft.tags=Some(query_scalar("SELECT name FROM recipe_tags JOIN tags ON tags.id=tag_id WHERE version_id=? ORDER BY position")
        .bind(v.id).fetch_all(&mut *db).await?);
    v.draft.ingredients = Some(
        query_as("SELECT * FROM recipe_ingredients WHERE version_id=? ORDER BY position")
            .bind(v.id)
            .fetch_all(&mut *db)
            .await?,
    );
    v.draft.steps = Some(
        query_as("SELECT * FROM recipe_steps WHERE version_id=? ORDER BY position")
            .bind(v.id)
            .fetch_all(db)
            .await?,
    );
    Ok(())
}

pub async fn save(pool: &SqlitePool, id: Option<i64>, d: Draft) -> Result<(Recipe, Version)> {
    d.validate(id.is_some())?;
    // Acquire the single SQLite writer before reading the optimistic version token.
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let db = &mut *tx;
    if !query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM categories WHERE id=?)")
        .bind(d.category_id)
        .fetch_one(&mut *db)
        .await?
    {
        return Err(Error::Invalid("Unknown category"));
    }
    let (id, number) = if let Some(id) = id {
        let current: i64 = query_scalar("SELECT version_no FROM current_recipes WHERE id=?")
            .bind(id)
            .fetch_one(&mut *db)
            .await?;
        if d.base_version_no != Some(current) {
            return Err(Error::Conflict(
                "A newer revision exists. Review it before saving.",
            ));
        }
        query("UPDATE recipes SET title=?,category_id=? WHERE id=?")
            .bind(&d.title)
            .bind(d.category_id)
            .bind(id)
            .execute(&mut *db)
            .await?;
        (id, current + 1)
    } else {
        let id = query("INSERT INTO recipes(title,category_id) VALUES (?,?)")
            .bind(&d.title)
            .bind(d.category_id)
            .execute(&mut *db)
            .await?
            .last_insert_rowid();
        (id, 1)
    };
    let vid=query("INSERT INTO recipe_versions
        (recipe_id,version_no,snapshot_title,snapshot_category_id,description,yield_amount,yield_unit,yield_text,equipment,source,notes,search_text)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
        .bind(id).bind(number).bind(&d.title).bind(d.category_id).bind(&d.description)
        .bind(&d.yield_amount).bind(&d.yield_unit).bind(&d.yield_text).bind(&d.equipment)
        .bind(&d.source).bind(&d.notes).bind(d.search_text()).execute(&mut *db).await?.last_insert_rowid();
    for (pos, name) in d.tags.iter().flatten().enumerate() {
        query("INSERT INTO tags(name) VALUES (?) ON CONFLICT(name) DO NOTHING")
            .bind(name)
            .execute(&mut *db)
            .await?;
        query("INSERT INTO recipe_tags(version_id,tag_id,position) SELECT ?,id,? FROM tags WHERE name=?")
            .bind(vid).bind(pos as i64).bind(name).execute(&mut *db).await?;
    }
    for (pos, i) in d.ingredients.iter().flatten().enumerate() {
        let key = i.name.trim().to_lowercase();
        query("INSERT INTO ingredients(name,lookup_name) VALUES (?,?) ON CONFLICT(lookup_name) DO NOTHING")
            .bind(&i.name).bind(&key).execute(&mut *db).await?;
        query("INSERT INTO recipe_ingredients
            (version_id,ingredient_id,position,name,amount,amount_text,unit,prep,note,safety_critical)
            SELECT ?,id,?,?,?,?,?,?,?,? FROM ingredients WHERE lookup_name=?")
            .bind(vid).bind(pos as i64).bind(&i.name).bind(&i.amount).bind(&i.amount_text)
            .bind(&i.unit).bind(&i.prep).bind(&i.note).bind(i.safety_critical.unwrap_or(false))
            .bind(key).execute(&mut *db).await?;
    }
    for (pos, s) in d.steps.iter().flatten().enumerate() {
        query("INSERT INTO recipe_steps(version_id,position,instruction,duration,duration_unit,temperature,temperature_unit)
            VALUES (?,?,?,?,?,?,?)")
            .bind(vid).bind(pos as i64).bind(&s.instruction).bind(&s.duration).bind(&s.duration_unit)
            .bind(&s.temperature).bind(&s.temperature_unit).execute(&mut *db).await?;
    }
    let result = (recipe(db, id).await?, version(db, id, vid).await?);
    tx.commit().await?;
    Ok(result)
}
