use axum::{
    Router,
    body::{Body, to_bytes},
    http::Request,
};
use serde_json::{Value, json};
use smokelab::{app, connect};
use sqlx::{SqlitePool, migrate::Migrator, query, query_scalar};
use tempfile::tempdir;
use tower::ServiceExt;

async fn api(router: &Router, verb: &str, path: &str, input: Value, status: u16) -> Value {
    let response = router
        .clone()
        .oneshot(
            Request::builder()
                .method(verb)
                .uri(format!("/api/v1{path}"))
                .header("content-type", "application/json")
                .body(Body::from(input.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let code = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    let data: Value = serde_json::from_slice(&bytes).unwrap();
    assert_eq!(code, status, "{data}");
    if status >= 400 {
        assert!(data["error"]["message"].is_string())
    }
    data
}

#[tokio::test]
async fn upgrade_and_restart_preserve_ordered_snapshots() {
    let d = tempdir().unwrap();
    let url = format!("sqlite://{}/test.db", d.path().display());
    let migrations = d.path().join("migrations");
    std::fs::create_dir(&migrations).unwrap();
    std::fs::write(
        migrations.join("0001_recipes.sql"),
        include_str!("../../migrations/0001_recipes.sql"),
    )
    .unwrap();
    let old = SqlitePool::connect(&format!("{url}?mode=rwc"))
        .await
        .unwrap();
    Migrator::new(migrations.as_path())
        .await
        .unwrap()
        .run(&old)
        .await
        .unwrap();
    let router = app(old.clone());
    let soup = json!({"title":"Ciorbă","category_id":1,"tags":["A","B"],"ingredients":[{"name":"Salt","amount_text":"to taste"},{"name":"Onion","amount":"2.50"}],"steps":[{"instruction":"Cut"},{"instruction":"Stir","duration":"1","duration_unit":"min"}]});
    api(&router, "POST", "/recipes", soup, 201).await;
    let path = "/recipes/1/versions/1";
    let original = api(&router, "GET", path, Value::Null, 200).await;
    assert_eq!(original["ingredients"][1]["amount"], "2.50");
    assert_eq!(original["steps"][0]["instruction"], "Cut");
    old.close().await;
    for _ in 0..2 {
        let db = connect(&url).await.unwrap();
        assert_eq!(
            query_scalar::<_, i64>("SELECT COUNT(*) FROM _sqlx_migrations")
                .fetch_one(&db)
                .await
                .unwrap(),
            3
        );
        assert_eq!(
            query_scalar::<_, String>("PRAGMA journal_mode")
                .fetch_one(&db)
                .await
                .unwrap(),
            "wal"
        );
        assert_eq!(
            api(&app(db.clone()), "GET", path, Value::Null, 200).await,
            original
        );
        assert!(
            query("DELETE FROM recipe_steps")
                .execute(&db)
                .await
                .is_err()
        );
        assert!(
            query("INSERT INTO batches(label,version_id) VALUES ('test',50)")
                .execute(&db)
                .await
                .is_err()
        );
        db.close().await;
    }
}

#[tokio::test]
async fn failed_step_insert_rolls_back_parent_and_children() {
    let d = tempdir().unwrap();
    let db = connect(&format!("sqlite://{}/test.db", d.path().display()))
        .await
        .unwrap();
    let router = app(db.clone());
    query("CREATE TRIGGER force_failure BEFORE INSERT ON recipe_steps BEGIN SELECT RAISE(ABORT,'failure'); END").execute(&db).await.unwrap();
    api(&router,"POST","/recipes",json!({"title":"Test","category_id":1,"ingredients":[{"name":"Potato"}],"steps":[{"instruction":"Cut"}]}),500).await;
    for table in [
        "recipes",
        "recipe_versions",
        "ingredients",
        "recipe_ingredients",
        "recipe_steps",
    ] {
        assert_eq!(
            query_scalar::<_, i64>(&format!("SELECT count(*) FROM {table}"))
                .fetch_one(&db)
                .await
                .unwrap(),
            0
        );
    }
    db.close().await;
}

#[tokio::test]
async fn conflict_and_literal_unicode_search() {
    let d = tempdir().unwrap();
    let db = connect(&format!("sqlite://{}/test.db", d.path().display()))
        .await
        .unwrap();
    let router = app(db.clone());
    let mut draft = json!({"title":"Mușchi 10%","category_id":1});
    api(&router, "POST", "/recipes", draft.clone(), 201).await;
    for q in ["MU%C8%98CHI", "%25", "_", "%27"] {
        let page = api(&router, "GET", &format!("/recipes?q={q}"), Value::Null, 200).await;
        assert_eq!(page["total"], if q == "_" || q == "%27" { 0 } else { 1 });
    }
    draft["base_version_no"] = json!(1);
    draft["title"] = json!("Revision");
    api(&router, "POST", "/recipes/1/versions", draft.clone(), 201).await;
    api(&router, "POST", "/recipes/1/versions", draft, 409).await;
    let history = api(&router, "GET", "/recipes/1/versions", Value::Null, 200).await;
    assert_eq!(history["items"][1]["title"], "Mușchi 10%");
    db.close().await;
}

#[tokio::test]
async fn reject_bad_quantities_and_measurement_units() {
    let d = tempdir().unwrap();
    let db = connect(&format!("sqlite://{}/test.db", d.path().display()))
        .await
        .unwrap();
    let router = app(db.clone());
    for amount in ["0", "0.00", "1.1.1", "NaN", "1e-9", "-1"] {
        api(
            &router,
            "POST",
            "/recipes",
            json!({"title":"Test","category_id":1,"ingredients":[{"name":"Herb","amount":amount}]}),
            422,
        )
        .await;
    }
    api(&router,"POST","/recipes",json!({"title":"Test","category_id":1,"steps":[{"instruction":"Heat","temperature":"3","temperature_unit":"min"}]}),422).await;
    db.close().await;
}
