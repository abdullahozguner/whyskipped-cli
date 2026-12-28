# Changelog

## 0.2.0

### Added

- Preview a branch push from staged files and workflow definitions in the Git index.
- Compare committed snapshots for pushes and pull requests. Check tag filters, pull request activity types and commit skip instructions.
- Find the YAML line behind a filter decision. Use `--jobs` to inspect supported conditions and dependencies.
- Select one workflow with `--expect` and get exit code 3 for a skip. The version 1 JSON report now includes the input mode.
- Try a docs-only pull request and a source change with `--demo --jobs`. The package includes the MIT license.

### Changed

- Read workflow blobs in batches and select an expected workflow before reading its contents.
- Report `UNKNOWN` when a path filter depends on a diff beyond the 3,000-entry window. Stop with a diagnostic for ambiguous revisions, incomplete shallow history or a conflicted index.
- Omit invalid job IDs and complex YAML keys from diagnostics.

### Fixed

- Respect UTF-8 commit messages and Unicode refs across Git display settings. Preserve CRLF line numbers and the executable's LF shebang on Windows.
- Exclude intent-to-add placeholders while keeping staged deletions and real empty files. Reject drive paths, nested Git previews and ambiguous workflow filenames.
- Recognize `skip-checks: true` only as a final Git trailer. Local comment settings no longer change push or pull request decisions.
- Ignore irrelevant filter patterns, handle doubled apostrophes in job comparisons and propagate malformed dependencies through `always()`.

## 0.1.0-alpha.1 · 2026-12-28

Initial local preview for manually supplied paths, branch pushes and pull requests.
