use std::env;
#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt::init();
    let url = env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite://smokelab.sqlite".into());
    let port: u16 = env::var("PORT").unwrap_or_else(|_| "3000".into()).parse()?;
    let pool = smokelab::connect(&url).await?;
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", port)).await?;
    tracing::info!("SmokeLab listening on http://{}", listener.local_addr()?);
    axum::serve(listener, smokelab::app(pool)).await?;
    Ok(())
}
