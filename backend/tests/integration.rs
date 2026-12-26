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
    std::fs::write(
        migrations.join("0002_batch_reference.sql"),
        include_str!("../../migrations/0002_batch_reference.sql"),
    )
    .unwrap();
    Migrator::new(migrations.as_path())
        .await
        .unwrap()
        .run(&old)
        .await
        .unwrap();
    query("INSERT INTO batches (version_id,label,rating) VALUES (1,'Prior run',8)")
        .execute(&old)
        .await
        .unwrap();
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
        let batch = api(&app(db.clone()), "GET", "/batches/1", Value::Null, 200).await;
        assert_eq!(batch["recipe_id"], 1);
        assert_eq!(batch["version_id"], 1);
        assert_eq!(batch["label"], "Prior run");
        assert_eq!(batch["rating"], 8);
        assert_eq!(batch["events"], json!([]));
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

#[tokio::test]
async fn concurrent_retry_replays_original_state_after_restart() {
    let d = tempdir().unwrap();
    let url = format!("sqlite://{}/retry.db", d.path().display());
    let db = connect(&url).await.unwrap();
    let r = app(db.clone());
    let create = json!({"request_id":"create","label":"Test soup"});
    let (a, b) = tokio::join!(
        api(&r, "POST", "/batches", create.clone(), 201),
        api(&r, "POST", "/batches", create.clone(), 201)
    );
    assert_eq!(a, b);
    assert_eq!(a["planned_ingredient_ids"], json!([]));
    let entry = json!({"request_id":"evt","event_type":"measurement","text":"Temperature","value":"-1.5","unit":"C"});
    let path = "/batches/1/events";
    let (a, b) = tokio::join!(
        api(&r, "POST", path, entry.clone(), 201),
        api(&r, "POST", path, entry.clone(), 201)
    );
    assert_eq!(a, b);
    assert_eq!(a["events"].as_array().unwrap().len(), 1);
    api(
        &r,
        "POST",
        path,
        json!({"request_id":"evt","text":"different","event_type":"note"}),
        409,
    )
    .await;
    api(&r,"POST",path,json!({"request_id":"fix","text":"Temperature","event_type":"correction","supersedes_event_id":1,"value":"4","unit":"C"}),201).await;
    api(
        &r,
        "PATCH",
        "/batches/1",
        json!({"request_id":"done","status":"completed","rating":8}),
        200,
    )
    .await;
    db.close().await;
    let db = connect(&url).await.unwrap();
    let r = app(db.clone());
    assert_eq!(api(&r, "POST", path, entry, 201).await, a);
    assert_eq!(
        query_scalar::<_, i64>("SELECT count(*) FROM batch_measurements")
            .fetch_one(&db)
            .await
            .unwrap(),
        2
    );
    assert!(
        query("UPDATE batch_events SET text='lost'")
            .execute(&db)
            .await
            .is_err()
    );
    let latest = api(&r, "GET", "/batches/1", Value::Null, 200).await;
    assert_eq!(latest["rating"], 8);
    assert_eq!(latest["events"][1]["supersedes_event_id"], 1);
    let draft = api(&r, "POST", "/batches/1/recipe-draft", Value::Null, 200).await;
    assert_eq!(draft["notes"], "Temperature: 4 C");
    db.close().await;
}

#[tokio::test]
async fn planned_references_are_scoped_and_promotion_preserves_flags() {
    let d = tempdir().unwrap();
    let db = connect(&format!("sqlite://{}/plan.db", d.path().display()))
        .await
        .unwrap();
    let r = app(db.clone());
    let recipe = json!({"title":"Test","category_id":1,"ingredients":[{"name":"First"},{"name":"Second","amount":"9","safety_critical":true}]});
    api(&r, "POST", "/recipes", recipe.clone(), 201).await;
    api(&r, "POST", "/recipes", recipe, 201).await;
    let batch = api(
        &r,
        "POST",
        "/batches",
        json!({"request_id":"run","label":"Try","version_id":2}),
        201,
    )
    .await;
    assert_eq!(batch["planned_ingredient_ids"], json!([3, 4]));
    let mut add = json!({"request_id":"item","name":"Second","planned_ingredient_id":2});
    api(&r, "POST", "/batches/1/ingredients", add.clone(), 422).await;
    add["planned_ingredient_id"] = json!(4);
    api(&r, "POST", "/batches/1/ingredients", add, 201).await;
    let draft = api(&r, "POST", "/batches/1/recipe-draft", Value::Null, 200).await;
    assert_eq!(draft["ingredients"].as_array().unwrap().len(), 1);
    assert_eq!(draft["ingredients"][0]["safety_critical"], true);
    assert_eq!(draft["ingredients"][0]["amount"], Value::Null);
    api(&r, "POST", "/recipes", draft, 201).await;
    db.close().await;
}

#[tokio::test]
async fn phases_and_corrections_cannot_cross_batches() {
    let d = tempdir().unwrap();
    let db = connect(&format!("sqlite://{}/phase.db", d.path().display()))
        .await
        .unwrap();
    let r = app(db.clone());
    for id in ["1", "2"] {
        api(
            &r,
            "POST",
            "/batches",
            json!({"request_id":id,"label":id}),
            201,
        )
        .await;
    }
    api(
        &r,
        "POST",
        "/batches/1/phases",
        json!({"request_id":"p","name":"Rest","target_at":"2030-02-31T12:30:00Z"}),
        422,
    )
    .await;
    api(
        &r,
        "POST",
        "/batches/1/phases",
        json!({"request_id":"p","name":"Rest","target_at":"2030-02-01T12:30:00Z"}),
        201,
    )
    .await;
    let start = api(
        &r,
        "PATCH",
        "/batches/1/phases/1",
        json!({"request_id":"s","state":"active","target_at":null}),
        200,
    )
    .await;
    assert_eq!(start["phases"][0]["target_at"], Value::Null);
    assert!(start["phases"][0]["started_at"].is_string());
    let entry = json!({"request_id":"note","event_type":"note","text":"Done","phase_id":1});
    api(&r, "POST", "/batches/2/events", entry.clone(), 404).await;
    api(&r, "POST", "/batches/1/events", entry, 201).await;
    api(&r,"POST","/batches/2/events",json!({"request_id":"cross","event_type":"correction","text":"Other","supersedes_event_id":1}),404).await;
    db.close().await;
}
