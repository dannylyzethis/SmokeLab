"""Exercise the documented SQLite backup procedure on disposable files only."""

import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path


def verify(directory):
    def database(name):
        connection = sqlite3.connect(directory / name)
        connection.execute("PRAGMA foreign_keys=ON")
        return closing(connection)

    migrations = Path(__file__).resolve().parents[1] / "migrations"
    with database("source") as source, database("backup") as backup, database("restored") as restored:
        source.execute("PRAGMA journal_mode=wal")
        source.executescript((migrations / "0001_recipes.sql").read_text(encoding="utf8"))
        source.executescript("""
            INSERT INTO recipes (title, category_id) VALUES ('Test', 1);
            INSERT INTO recipe_versions
                (recipe_id, version_no, snapshot_title, snapshot_category_id, search_text)
                VALUES (1, 1, 'Test', 1, 'test');
        """)
        source.executescript((migrations / "0002_batch_reference.sql").read_text(encoding="utf8"))
        source.executescript((migrations / "0003_cooking.sql").read_text(encoding="utf8"))
        source.execute("INSERT INTO batches (label,version_id) VALUES ('Fixture',1)")
        source.execute("INSERT INTO batch_events(batch_id,event_type,text) VALUES (1,'note','Test')")
        source.commit()
        source.backup(backup)
        backup.backup(restored)
        assert restored.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert not restored.execute("PRAGMA foreign_key_check").fetchall()
        assert list(source.iterdump()) == list(restored.iterdump())


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as folder:
        verify(Path(folder))
    print("SQLite WAL backup and restore passed")
