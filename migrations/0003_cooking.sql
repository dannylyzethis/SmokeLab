ALTER TABLE batches ADD COLUMN taste TEXT;
ALTER TABLE batches ADD COLUMN texture TEXT;
ALTER TABLE batches ADD COLUMN changes TEXT;
ALTER TABLE batches ADD COLUMN improvements TEXT;
CREATE INDEX batches_by_status ON batches(status,id);

CREATE TABLE batch_ingredients (
    id INTEGER PRIMARY KEY,
    batch_id INTEGER NOT NULL REFERENCES batches,
    planned_ingredient_id INTEGER REFERENCES recipe_ingredients,
    ingredient_id INTEGER NOT NULL REFERENCES ingredients,
    name TEXT NOT NULL CHECK(trim(name)<>''),
    amount TEXT, amount_text TEXT, unit TEXT, note TEXT,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX actuals_by_batch ON batch_ingredients(batch_id,id);
CREATE TRIGGER check_planned_ingredient BEFORE INSERT ON batch_ingredients
WHEN NEW.planned_ingredient_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM batches b JOIN recipe_ingredients i ON i.version_id=b.version_id
    WHERE b.id=NEW.batch_id AND i.id=NEW.planned_ingredient_id
)
BEGIN SELECT RAISE(ABORT,'Ingredient not from this version'); END;

CREATE TABLE batch_phases (
    id INTEGER PRIMARY KEY,
    batch_id INTEGER NOT NULL REFERENCES batches,
    position INTEGER NOT NULL CHECK(position>0),
    name TEXT NOT NULL CHECK(trim(name)<>''),
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','active','completed')),
    target_at TEXT, started_at TEXT, ended_at TEXT, notes TEXT,
    UNIQUE(batch_id,position), UNIQUE(batch_id,id)
) STRICT;

CREATE TABLE batch_events (
    id INTEGER PRIMARY KEY,
    batch_id INTEGER NOT NULL REFERENCES batches,
    phase_id INTEGER,
    event_type TEXT NOT NULL CHECK(event_type IN ('note','action','measurement','equipment','correction')),
    text TEXT NOT NULL CHECK(trim(text)<>''),
    value TEXT, unit TEXT, occurred_at TEXT,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    supersedes_event_id INTEGER UNIQUE,
    CHECK((event_type='correction') = (supersedes_event_id IS NOT NULL)),
    CHECK(supersedes_event_id < id),
    CHECK((value IS NULL) = (unit IS NULL)),
    CHECK(event_type<>'measurement' OR value IS NOT NULL),
    UNIQUE(batch_id,id),
    FOREIGN KEY(batch_id,phase_id) REFERENCES batch_phases(batch_id,id),
    FOREIGN KEY(batch_id,supersedes_event_id) REFERENCES batch_events(batch_id,id)
) STRICT;

CREATE TABLE batch_measurements (
    id INTEGER PRIMARY KEY,
    batch_id INTEGER NOT NULL REFERENCES batches,
    phase_id INTEGER, event_id INTEGER NOT NULL UNIQUE,
    type TEXT NOT NULL, value TEXT NOT NULL, unit TEXT NOT NULL, location TEXT,
    recorded_at TEXT NOT NULL,
    FOREIGN KEY(batch_id,phase_id) REFERENCES batch_phases(batch_id,id),
    FOREIGN KEY(batch_id,event_id) REFERENCES batch_events(batch_id,id)
) STRICT;
CREATE INDEX measurements_by_batch ON batch_measurements(batch_id,id);
CREATE TRIGGER record_measurement AFTER INSERT ON batch_events
WHEN NEW.value IS NOT NULL
BEGIN
    INSERT INTO batch_measurements(batch_id,phase_id,event_id,type,value,unit,recorded_at)
    VALUES (NEW.batch_id,NEW.phase_id,NEW.id,NEW.text,NEW.value,NEW.unit,NEW.recorded_at);
END;

-- Cache only mutable fields and offsets into immutable logs for exact retry responses.
CREATE TABLE batch_requests (
    request_id TEXT PRIMARY KEY CHECK(trim(request_id)<>''),
    batch_id INTEGER NOT NULL REFERENCES batches,
    request TEXT NOT NULL, snapshot TEXT NOT NULL,
    last_event INTEGER NOT NULL, last_ingredient INTEGER NOT NULL
) STRICT;
CREATE TRIGGER forbid_UPDATE_batch_ingredients BEFORE UPDATE ON batch_ingredients
BEGIN SELECT RAISE(ABORT,'Cooking logs are append-only'); END;
CREATE TRIGGER forbid_DELETE_batch_ingredients BEFORE DELETE ON batch_ingredients
BEGIN SELECT RAISE(ABORT,'Cooking logs are append-only'); END;
CREATE TRIGGER forbid_UPDATE_batch_events BEFORE UPDATE ON batch_events
BEGIN SELECT RAISE(ABORT,'Cooking logs are append-only'); END;
CREATE TRIGGER forbid_DELETE_batch_events BEFORE DELETE ON batch_events
BEGIN SELECT RAISE(ABORT,'Cooking logs are append-only'); END;
CREATE TRIGGER forbid_UPDATE_batch_measurements BEFORE UPDATE ON batch_measurements
BEGIN SELECT RAISE(ABORT,'Cooking logs are append-only'); END;
CREATE TRIGGER forbid_DELETE_batch_measurements BEFORE DELETE ON batch_measurements
BEGIN SELECT RAISE(ABORT,'Cooking logs are append-only'); END;
