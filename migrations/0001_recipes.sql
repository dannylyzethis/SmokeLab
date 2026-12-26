CREATE TABLE categories (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK(trim(name)<>''),
    sort_order INTEGER NOT NULL
) STRICT;
INSERT INTO categories(name,sort_order) VALUES
('Soups/Broths',1),('Stews',2),('Romanian cuisine',3),('Smoking/Curing',4),
('BBQ',5),('Seafood',6),('Sauces',7),('Pasta/Rice',8),('Salads',9),
('Breakfast',10),('Desserts',11),('Other',12);

CREATE TABLE recipes (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL CHECK(trim(title)<>''),
    category_id INTEGER NOT NULL REFERENCES categories,
    favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
    archived_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX recipe_category ON recipes(category_id, archived_at);

CREATE TABLE recipe_versions (
    id INTEGER PRIMARY KEY,
    recipe_id INTEGER NOT NULL REFERENCES recipes,
    version_no INTEGER NOT NULL CHECK(version_no>0),
    snapshot_title TEXT NOT NULL CHECK(trim(snapshot_title)<>''),
    snapshot_category_id INTEGER NOT NULL REFERENCES categories,
    description TEXT, yield_amount TEXT, yield_unit TEXT, yield_text TEXT,
    equipment TEXT, source TEXT, notes TEXT,
    search_text TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(recipe_id,version_no)
) STRICT;
CREATE VIEW current_recipes AS
 SELECT r.*,v.id AS version_id,v.version_no,v.search_text
 FROM recipes r JOIN recipe_versions v
 ON v.id=(SELECT id FROM recipe_versions WHERE recipe_id=r.id ORDER BY version_no DESC LIMIT 1);

CREATE TABLE ingredients (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK(trim(name)<>''),
    lookup_name TEXT UNIQUE NOT NULL
) STRICT;
CREATE TABLE recipe_ingredients (
    id INTEGER PRIMARY KEY,
    version_id INTEGER NOT NULL REFERENCES recipe_versions,
    ingredient_id INTEGER NOT NULL REFERENCES ingredients,
    name TEXT NOT NULL CHECK(trim(name)<>''),
    position INTEGER NOT NULL CHECK(position>=0),
    amount TEXT, amount_text TEXT, unit TEXT, prep TEXT, note TEXT,
    safety_critical INTEGER NOT NULL CHECK(safety_critical IN (0,1)),
    UNIQUE(version_id,position)
) STRICT;
CREATE INDEX ingredient_versions ON recipe_ingredients(ingredient_id,version_id);

CREATE TABLE tags (
    id INTEGER PRIMARY KEY,
    name TEXT UNIQUE NOT NULL CHECK(trim(name)<>'')
) STRICT;
CREATE TABLE recipe_tags (
    version_id INTEGER NOT NULL REFERENCES recipe_versions,
    tag_id INTEGER NOT NULL REFERENCES tags,
    position INTEGER NOT NULL CHECK(position>=0),
    PRIMARY KEY(version_id,tag_id),
    UNIQUE(version_id,position)
) STRICT;
CREATE TABLE recipe_steps (
    id INTEGER PRIMARY KEY,
    version_id INTEGER NOT NULL REFERENCES recipe_versions,
    position INTEGER NOT NULL CHECK(position>=0),
    instruction TEXT NOT NULL CHECK(trim(instruction)<>''),
    duration TEXT, duration_unit TEXT, temperature TEXT, temperature_unit TEXT,
    UNIQUE(version_id,position)
) STRICT;
CREATE TRIGGER forbid_UPDATE_recipe_versions BEFORE UPDATE ON recipe_versions
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_DELETE_recipe_versions BEFORE DELETE ON recipe_versions
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_UPDATE_recipe_ingredients BEFORE UPDATE ON recipe_ingredients
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_DELETE_recipe_ingredients BEFORE DELETE ON recipe_ingredients
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_UPDATE_recipe_steps BEFORE UPDATE ON recipe_steps
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_DELETE_recipe_steps BEFORE DELETE ON recipe_steps
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_UPDATE_recipe_tags BEFORE UPDATE ON recipe_tags
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_DELETE_recipe_tags BEFORE DELETE ON recipe_tags
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_UPDATE_tags BEFORE UPDATE ON tags
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
CREATE TRIGGER forbid_DELETE_tags BEFORE DELETE ON tags
BEGIN SELECT RAISE(ABORT,'Recipe history is immutable'); END;
