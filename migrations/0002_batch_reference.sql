-- Reserve exact version references for future runs. No batch endpoints in v0.1.
CREATE TABLE batches (
    id INTEGER PRIMARY KEY,
    version_id INTEGER REFERENCES recipe_versions,
    label TEXT NOT NULL CHECK(trim(label)<>''),
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','completed','archived')),
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ended_at TEXT, rating INTEGER CHECK(rating BETWEEN 1 AND 10), summary TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX batches_by_version ON batches(version_id,started_at);
