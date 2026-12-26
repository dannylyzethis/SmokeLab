# SmokeLab v0.2 review

## Milestone 2 · Cooking mode

- Start an ad hoc session or cook any saved version. Compare planned and actual ingredients. Log actions, notes, equipment, measurements and corrections. Persist phase targets and track manual starts and finishes.
- Finish, rate, review, archive and restore batches. Generate a separate editable recipe draft from recorded actuals. Preserve safety flags on explicitly linked ingredients.
- Migration 0003 adds session records, measurements and transaction receipts. Same-tab recovery keeps pending writes across reloads. No real personal database was opened.

### Local verification

Clean checkout a80af92 passed the [README checks](README.md#verification) on Linux with Rust 1.101.0, Node 24 and system Chromium. Used cached dependencies with npm ci --offline --no-audit, CARGO_NET_OFFLINE=true, RUSTUP_TOOLCHAIN=stable and CARGO_TARGET_DIR=/tmp/target. Final live command was `SMOKELAB_BIN=/tmp/target/debug/smokelab npm test --prefix tests` from the checkout root.

| Checks | Passed |
| --- | --- |
| Rust unit and integration, including populated v0.1 upgrade | 8/8 |
| SQLite online backup, restore and integrity | 1/1 |
| React component tests | 10/10 |
| Live API and Chromium workflows covering A1–A11 | 17/17 |

Formatting, check, Clippy with warnings denied, backend build, generated types, typecheck and frontend build passed. Two initial browser assertions failed to locate populated textareas. Accessible role and name selectors confirmed the preserved values. The lost-response test drops the reply after commit, reloads, retries and verifies only one event exists.

### Review boundary

The app remains loopback-only. Chromium viewport tests do not verify physical iPhone or Safari behavior. Hosted CI was not executed. The existing Vite icon-library warnings remain. Browser recovery is limited to the current tab. No offline launch, background timer, curing calculator or food-safety assessment is provided. Review cooking mode before starting Milestone 3.

# SmokeLab v0.1 review

## Milestone 0 · Foundation

Initialized a local Git monorepo from the supplied plan. No checkpoint archive, existing database or remote was present. Backend and frontend leads reviewed the initial OpenAPI contract. Generated TypeScript and live response validation keep the client and tests aligned. The lead integrated backend, frontend and QA branches locally. No owner approval or hosted CI run is assumed.

- Added lockfiles, CI, loopback safeguards, architecture decisions and migrations 0001 and 0002.
- Verified a clean clone builds, regeneration produces no diff, fresh migration and upgrade preserve data, and repeat startup preserves history. The separate WAL backup check passed with a matching restored dump.
- The server trusts local processes. Review deployment security before any remote access.

## Milestone 1 · Recipe management

Added recipe creation, detail, editing, duplication, ordered ingredients and steps, immutable history, archive and restore, favorites, filters and search. A concurrent revision against a stale base returns 409. The database starts with categories only.

### Verification on Linux

Ran the [README commands](README.md#verification) on a clean clone of e6234b2 with Rust 1.101.0, Node 24.22.3, cached locked dependencies and system Chromium. Local npm installs used --offline --no-audit. Cargo used CARGO_NET_OFFLINE=true, RUSTUP_TOOLCHAIN=stable (same pinned compiler) and CARGO_TARGET_DIR=/tmp/target. The final acceptance command from the root was `SMOKELAB_BIN=/tmp/target/debug/smokelab npm test --prefix tests`.

| Gate | Result |
| --- | --- |
| Cargo fmt, check, Clippy with warnings denied, build | Passed |
| Rust tests including forced rollback, migration upgrade and host validation | 5/5 |
| SQLite online backup and restore | 1/1 |
| Generated API types, TypeScript check and Vite production build | Passed |
| React editor tests | 4/4 |
| Live OpenAPI and persistence scenarios A1–A5 | 6/6 |
| Chromium including A10 at 375×812 and 1440×900, plus library actions | 3/3 |

Initial browser runs timed out locating the Category dropdown. Switching to the accessible combobox role and name resolved the issue. Vite reports two lucide-react use-client directive warnings in the client-only bundle. No physical iPhone, Safari or Windows test was run. A4 rating and A5 batch reference checks use direct temporary SQL fixtures. Recipe search preserves accents. Unsaved edits are in memory. No session workflow, export service or remote deployment is included.

### Review boundary

Review the local recipe workflow and contract. After owner review, the next milestone would define idempotent session writes, actuals, event history and promotion to a draft. Work stops here.
