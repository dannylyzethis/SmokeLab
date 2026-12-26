// Keep the local, unauthenticated service off arbitrary browser origins.
use axum::{
    Json,
    extract::Request,
    http::{HeaderMap, Method, StatusCode, header, uri::Authority},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde_json::json;

fn allowed(headers: &HeaderMap, method: &Method) -> bool {
    let host = headers.get(header::HOST);
    if let Some(value) = host {
        let Ok(authority) = Authority::try_from(value.as_bytes()) else {
            return false;
        };
        if !matches!(authority.host(), "localhost" | "127.0.0.1" | "[::1]") {
            return false;
        }
    }
    if method == Method::GET || method == Method::HEAD {
        return true;
    }
    if let Some(site) = headers.get("sec-fetch-site")
        && site != "same-origin"
        && site != "none"
    {
        return false;
    }
    // Non-browser clients may omit Origin. Axum's Json extractor separately
    // rejects form and text payloads. No CORS preflight permissions are granted.
    match headers.get(header::ORIGIN) {
        None => true,
        Some(origin) => {
            host.is_some_and(|h| origin.as_bytes().strip_prefix(b"http://") == Some(h.as_bytes()))
        }
    }
}

pub async fn local_only(req: Request, next: Next) -> Response {
    if !allowed(req.headers(), req.method()) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({"error":{"code":"forbidden","message":"Use the local SmokeLab origin"}})),
        )
            .into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restrict_browser_writes_and_host() {
        let mut headers = HeaderMap::new();
        headers.insert(header::HOST, "localhost:3000".parse().unwrap());
        assert!(allowed(&headers, &Method::POST));
        headers.insert(header::ORIGIN, "http://localhost:3000".parse().unwrap());
        assert!(allowed(&headers, &Method::POST));
        for origin in ["null", "http://localhost:4000", "http://example.org"] {
            headers.insert(header::ORIGIN, origin.parse().unwrap());
            assert!(!allowed(&headers, &Method::PATCH));
        }
        headers.insert(header::HOST, "localhost.example.org".parse().unwrap());
        assert!(!allowed(&headers, &Method::GET));
    }
}
