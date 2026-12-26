mod batches;
mod model;
mod security;
mod store;

use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, Path, Query, State,
        rejection::{JsonRejection, QueryRejection},
    },
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use model::*;
use serde::{Deserialize, Serialize};
use serde_json::json;
use sqlx::{
    SqlitePool, query, query_as, query_scalar,
    sqlite::{SqliteConnectOptions, SqliteJournalMode},
};
use std::{str::FromStr, time::Duration};
use tower_http::services::ServeDir;

pub async fn connect(url: &str) -> Result<SqlitePool, sqlx::Error> {
    let options = SqliteConnectOptions::from_str(url)?
        .create_if_missing(true)
        .foreign_keys(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));
    let pool = SqlitePool::connect_with(options).await?;
    sqlx::migrate!("../migrations").run(&pool).await?;
    Ok(pool)
}

pub fn app(pool: SqlitePool) -> Router {
    let api = Router::new()
        .merge(batches::routes())
        .route("/health", get(async || Json(json!({"status":"ok"}))))
        .route("/categories", get(categories).post(create_category))
        .route("/recipes", get(recipes).post(create))
        .route("/recipes/{id}", get(detail).patch(patch))
        .route("/recipes/{id}/versions", get(history).post(revise))
        .route("/recipes/{id}/versions/{vid}", get(version))
        .fallback(async || Error::Missing);
    Router::new()
        .nest("/api/v1", api)
        .fallback_service(ServeDir::new("frontend/dist"))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .layer(axum::middleware::from_fn(security::local_only))
        .with_state(pool)
}

type Result<T, E = Error> = std::result::Result<T, E>;
enum Error {
    Invalid(&'static str),
    Missing,
    Conflict(&'static str),
    Internal,
}
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        match e {
            sqlx::Error::RowNotFound => Self::Missing,
            sqlx::Error::Database(ref d) if d.is_unique_violation() => {
                Self::Conflict("Already exists")
            }
            _ => {
                tracing::error!(error=%e,"Database operation failed");
                Self::Internal
            }
        }
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (status, code, message) = match self {
            Self::Invalid(m) => (422, "invalid", m),
            Self::Missing => (404, "not_found", "Record not found"),
            Self::Conflict(m) => (409, "conflict", m),
            Self::Internal => (500, "internal", "Database operation failed"),
        };
        (
            StatusCode::from_u16(status).unwrap(),
            Json(json!({"error":{"code":code,"message":message}})),
        )
            .into_response()
    }
}
type Db = State<SqlitePool>;
type Body<T> = Result<Json<T>, JsonRejection>;
impl From<JsonRejection> for Error {
    fn from(_: JsonRejection) -> Self {
        Self::Invalid("Expected valid JSON with the required fields and types (maximum 1 MiB)")
    }
}
fn positive(value: String) -> Result<i64> {
    value
        .parse::<i64>()
        .ok()
        .filter(|id| *id > 0)
        .ok_or(Error::Invalid("Expected a positive ID"))
}

#[derive(Deserialize)]
struct Params {
    status: Option<String>,
    page: Option<u32>,
    page_size: Option<u32>,
    q: Option<String>,
    category_id: Option<i64>,
    archived: Option<bool>,
    favorite: Option<bool>,
}
type Filters = Result<Query<Params>, QueryRejection>;
#[derive(Serialize)]
struct Page<T> {
    items: Vec<T>,
    total: i64,
    page: u32,
    page_size: u32,
}
impl<T> Page<T> {
    fn new(filters: Filters) -> Result<(Params, Self)> {
        let Query(f) = filters.map_err(|_| Error::Invalid("Invalid query parameters"))?;
        let page = f.page.unwrap_or(1);
        let page_size = f.page_size.unwrap_or(20);
        if page == 0 || !(1..=100).contains(&page_size) || f.category_id.is_some_and(|id| id <= 0) {
            return Err(Error::Invalid(
                "Page and category ID must be positive, page size 1–100",
            ));
        }
        Ok((
            f,
            Self {
                items: vec![],
                total: 0,
                page,
                page_size,
            },
        ))
    }
    fn offset(&self) -> i64 {
        i64::from(self.page - 1) * i64::from(self.page_size)
    }
}

async fn categories(State(pool): Db, filters: Filters) -> Result<Json<Page<Category>>> {
    let (_, mut page) = Page::new(filters)?;
    let mut tx = pool.begin().await?;
    page.total = query_scalar("SELECT count(*) FROM categories")
        .fetch_one(&mut *tx)
        .await?;
    page.items = query_as("SELECT * FROM categories ORDER BY sort_order,id LIMIT ? OFFSET ?")
        .bind(page.page_size)
        .bind(page.offset())
        .fetch_all(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(page))
}
async fn create_category(
    State(pool): Db,
    input: Body<NewCategory>,
) -> Result<(StatusCode, Json<Category>)> {
    let Json(c) = input?;
    let name = c.name.trim();
    if name.is_empty() {
        return Err(Error::Invalid("Category name is required"));
    }
    let category = query_as(
        "INSERT INTO categories(name,sort_order)
        SELECT ?,coalesce(max(sort_order),0)+1 FROM categories RETURNING *",
    )
    .bind(name)
    .fetch_one(&pool)
    .await?;
    Ok((StatusCode::CREATED, Json(category)))
}

async fn recipes(State(pool): Db, filters: Filters) -> Result<Json<Page<Recipe>>> {
    let (f, mut page) = Page::new(filters)?;
    let mut tx = pool.begin().await?;
    let from = "FROM current_recipes WHERE (archived_at IS NOT NULL)=?1
        AND (?2 IS NULL OR favorite=?2) AND (?3 IS NULL OR category_id=?3)
        AND instr(search_text,?4)>0";
    let term = f.q.unwrap_or_default().trim().to_lowercase();
    let archived = f.archived.unwrap_or(false);
    page.total = query_scalar(&format!("SELECT count(*) {from}"))
        .bind(archived)
        .bind(f.favorite)
        .bind(f.category_id)
        .bind(&term)
        .fetch_one(&mut *tx)
        .await?;
    page.items = query_as(&format!(
        "SELECT * {from} ORDER BY version_id DESC LIMIT ?5 OFFSET ?6"
    ))
    .bind(archived)
    .bind(f.favorite)
    .bind(f.category_id)
    .bind(term)
    .bind(page.page_size)
    .bind(page.offset())
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    Ok(Json(page))
}

async fn create(State(pool): Db, input: Body<Draft>) -> Result<(StatusCode, Json<Recipe>)> {
    Ok((
        StatusCode::CREATED,
        Json(store::save(&pool, None, input?.0).await?.0),
    ))
}
async fn detail(State(pool): Db, Path(id): Path<String>) -> Result<Json<Recipe>> {
    Ok(Json(
        store::recipe(&mut *pool.acquire().await?, positive(id)?).await?,
    ))
}
async fn patch(
    State(pool): Db,
    Path(id): Path<String>,
    input: Body<Patch>,
) -> Result<Json<Recipe>> {
    let id = positive(id)?;
    let Json(p) = input?;
    if p.favorite.is_none() && p.archived.is_none() {
        return Err(Error::Invalid("Provide favorite or archived"));
    }
    let mut tx = pool.begin().await?;
    query(
        "UPDATE recipes SET favorite=coalesce(?,favorite),
        archived_at=CASE ? WHEN 1 THEN coalesce(archived_at,strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        WHEN 0 THEN NULL ELSE archived_at END WHERE id=?",
    )
    .bind(p.favorite)
    .bind(p.archived)
    .bind(id)
    .execute(&mut *tx)
    .await?;
    let result = store::recipe(&mut tx, id).await?;
    tx.commit().await?;
    Ok(Json(result))
}
async fn revise(
    State(pool): Db,
    Path(id): Path<String>,
    input: Body<Draft>,
) -> Result<(StatusCode, Json<Version>)> {
    Ok((
        StatusCode::CREATED,
        Json(store::save(&pool, Some(positive(id)?), input?.0).await?.1),
    ))
}
async fn version(
    State(pool): Db,
    Path((id, vid)): Path<(String, String)>,
) -> Result<Json<Version>> {
    Ok(Json(
        store::version(&mut *pool.acquire().await?, positive(id)?, positive(vid)?).await?,
    ))
}
async fn history(
    State(pool): Db,
    Path(id): Path<String>,
    filters: Filters,
) -> Result<Json<Page<Version>>> {
    let id = positive(id)?;
    let (_, mut page) = Page::new(filters)?;
    let mut tx = pool.begin().await?;
    page.total = query_scalar("SELECT count(*) FROM recipe_versions WHERE recipe_id=?")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    if page.total == 0 {
        return Err(Error::Missing);
    }
    page.items = query_as(&format!(
        "{} WHERE recipe_id=? ORDER BY version_no DESC LIMIT ? OFFSET ?",
        store::VERSION_SELECT
    ))
    .bind(id)
    .bind(page.page_size)
    .bind(page.offset())
    .fetch_all(&mut *tx)
    .await?;
    for v in &mut page.items {
        store::populate(&mut tx, v).await?;
    }
    tx.commit().await?;
    Ok(Json(page))
}
