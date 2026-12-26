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
