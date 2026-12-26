# SmokeLab architecture

One Axum process serves the Vite build and JSON under /api/v1. Tokio handles requests and SQLx uses bundled SQLite. The single source of schema changes is the numbered SQL in [migrations](../migrations). SQLx embeds it at build time and tracks checksums on startup. Append migrations after release. Never edit a migration already applied to personal data.

## ADR 1 · Save complete revisions

A recipe is a stable library entry. Save a new, ordered snapshot in a transaction with the current title and category update. The current_recipes view selects the largest version number per recipe. The client sends base_version_no so competing writers get a conflict instead of overwriting work. Keep favorite and archival flags on the parent. There is no destructive API.

```mermaid
erDiagram
    categories ||--o{ recipes : classifies
    categories ||--o{ recipe_versions : classified
    recipes ||--|{ recipe_versions : owns
    recipe_versions ||--o{ recipe_ingredients : orders
    ingredients ||--o{ recipe_ingredients : identifies
    recipe_versions ||--o{ recipe_steps : orders
    recipe_versions ||--o{ recipe_tags : lists
    tags ||--o{ recipe_tags : labels
    recipe_versions o|--o{ batches : references
```

The plan's recipe_tags join is keyed by version to retain historical tags. Categories are append-only via the API. Store exact ingredient spelling alongside the lookup ID. Update/delete triggers protect history against accidental SQL changes. The database owner can still modify the file directly. Store decimal measurements as strings to avoid binary rounding. Keep free text, units and safety flags intact. No scaling, conversion or safety assessment is performed.

Use Unicode lowercase search text per version because SQLite's built-in NOCASE covers only ASCII. Literal substring searches scan current records. This is suitable for a personal library. Accent folding and full-text indexing can be evaluated later. Migration 2 reserves a foreign key for runs and enforces rating and status. Event tables and workflows await their own contracts.

## ADR 2 · Connectivity and ownership

SQLite on the PC is authoritative. Only a successful server response confirms a save. Treat open forms as transient and keep the page open through a failure. Check the library before retrying a create after a lost response. No offline queue or service worker. Before implementing cooking mode, define request IDs and replay behavior for actual entries. Consider IndexedDB for recoverable drafts with explicit conflict resolution.

## ADR 3 · Private local service

Bind to IPv4 loopback. Serve assets and API together. Preserve Host in the Vite development proxy. Reject foreign hosts and cross-origin browser writes. Require JSON for mutations and leave CORS disabled. Local programs and users on the same PC are trusted. Protect the database and backups with OS permissions and disk encryption. Before phone access, review authentication, session and CSRF protection, private networking and trusted HTTPS. Do not forward a public port.
