# SmokeLab v0.2 · recipes and cooking sessions

Local recipe notebook for a single trusted PC. The initial database has twelve categories and zero recipes. See [architecture and ER diagram](docs/architecture.md), [OpenAPI](docs/openapi.yaml) and [verification notes](CHANGELOG.md).

## Build and start

Install Git, Node.js 24 with npm, rustup and a native C build toolchain for bundled SQLite (Linux build-essential or Windows Visual Studio C++ Build Tools with Windows SDK). The repository selects Rust 1.101.0. Run these commands from the checkout root in a writable folder. First build needs network access.

```sh
npm ci --prefix frontend
npm run build --prefix frontend
cargo run --locked --manifest-path backend/Cargo.toml
```

Open http://127.0.0.1:3000 and stop with Ctrl+C. For an optimized local build add --release after cargo run. Keep the working directory at the repository root so frontend/dist and the default smokelab.sqlite file resolve correctly. Rebuild the web assets after changing the client. Set PORT to change the port or DATABASE_URL to a SQLx SQLite URL such as sqlite://another.sqlite before starting. Keep databases outside public asset folders and source control. There is no export endpoint in this release.

During development, leave the server on port 3000 and run `npm run dev --prefix frontend` in another terminal. Use the printed loopback URL. An iPhone cannot connect to the PC's loopback service. No authentication or TLS is included. Keep the service private.

## Cook and review

1. Open **Cooking sessions**, enter a name and choose **Start session**. Or open a recipe, select a saved version and choose **Start cooking**.
2. Log each ingredient as used. Logging a planned ingredient links it to that exact row and leaves the actual amount for you to supply. Record steps, notes, equipment, measurements and optional phases. All timestamps display in local time.
3. If an entry fails, keep the tab open and use **Retry**. This repeats the same request ID even across reloads. If the input itself needs correction, check the timeline before stopping retries and editing. Closing the tab can lose unsaved input. Only saved data is available from other browsers.
4. Finish and rate the session. **Review as recipe** opens a draft based on recorded actuals. Check the ingredients, amounts, safety flags, instructions and notes. Only **Save recipe** creates the new recipe.

A target time is a record, never a safety decision. Phase completion is manual. There are no background alarms or preservation calculations.

### Upgrade from v0.1

Back up and verify the existing database first. Stop the old process. Build v0.2 and point DATABASE_URL at the verified copy before testing. The third migration runs on startup. Use a different port when testing a different database to isolate browser recovery state. For rollback, use the previous executable with its pre-upgrade backup and preserve any newer data separately.

## Verification

```sh
python3 tests/backup.py
cargo fmt --manifest-path backend/Cargo.toml --check
cargo check --manifest-path backend/Cargo.toml --locked
cargo clippy --manifest-path backend/Cargo.toml --locked --all-targets -- -D warnings
cargo test --manifest-path backend/Cargo.toml --locked
cargo build --manifest-path backend/Cargo.toml --locked
npm run generate --prefix frontend
npm run typecheck --prefix frontend
npm test --prefix frontend
npm run build --prefix frontend
npm ci --prefix tests
cd tests
npx playwright install chromium
npm test
```

The backup test uses Python 3 with SQLite 3.37 or newer.

The acceptance suite starts independent servers on temporary databases. If using a custom Cargo target directory or Windows, set SMOKELAB_BIN to the absolute executable path. On Linux install Playwright system dependencies if needed. CI also checks that generated TypeScript matches OpenAPI.

## Safe local backup

Use the SQLite CLI from the root with the actual database path and **fresh unused** backup and verification filenames. Run the following in a shell. SQLite's online backup includes committed WAL data. Never copy just the live main file.

```sh
sqlite3 -readonly smokelab.sqlite ".backup smoke-backup.sqlite"
sqlite3 -readonly smoke-backup.sqlite ".backup restore-check.sqlite"
sqlite3 -readonly restore-check.sqlite "PRAGMA integrity_check; PRAGMA foreign_key_check; SELECT count(*) FROM recipes; SELECT count(*) FROM recipe_versions; SELECT count(*) FROM batches; SELECT count(*) FROM batch_events; SELECT count(*) FROM batch_ingredients;"
```

For a v0.1 backup, omit the last two count queries because event and actual ingredient tables arrive in v0.2.

Expect ok, no foreign key rows, and counts matching the source at backup time. Open the verification copy with DATABASE_URL=sqlite://restore-check.sqlite in the environment and inspect history. Store the backup privately on a separate device. For recovery stop the app, preserve all original files, and point it at a verified fresh copy. Never overwrite a personal database without confirmation.
