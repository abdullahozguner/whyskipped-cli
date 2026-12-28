# WhySkipped reference

[Quickstart](../README.md#quickstart) · [Filters](#trigger-filters) · [Jobs](#job-preview) · [JSON and exits](#json-and-exit-status) · [Limits](#boundaries) · [Verification](#verify-a-local-build)

## Choose a snapshot

Run the CLI from the project root. Git modes require a repository with an existing commit. Use one input mode per invocation.

| Preview | What WhySkipped reads |
| --- | --- |
| Staged | `--staged` reads workflows from the index and compares the index with HEAD. There is no new commit message to check. |
| Push | `push --base REF` reads workflows at the head commit, compares the base and head trees directly and checks commit messages in `base..head`. |
| Pull request | `pull_request --base REF` reads workflows at the head commit and compares the merge base with that commit. Only the head commit message is checked. |
| Manual | `--file PATH` reads workflows from disk and uses the paths you supply. It does not check commit messages. |

### Select files and revisions

- `git add --intent-to-add` only records a placeholder. The staged preview follows Git's visible commit diff. It omits new placeholders, counts staged deletions, and still reports a genuinely staged empty workflow as UNKNOWN.
- In commit mode the head defaults to HEAD. Override it with `--head REF`. For a historical branch push also provide `--branch NAME`. Use a full ref or commit ID to disambiguate Git revisions. No automatic fetch is performed.
- In a shallow checkout, both commit IDs can resolve even when an intervening commit is missing. If either side of the comparison reaches a root outside the shared history, WhySkipped stops with exit 1. Deepen the checkout before retrying. A shared shallow boundary is fine.
- Branch pushes infer the current branch for a local HEAD when possible. On a detached HEAD supply `--branch NAME`. Supply the short name for `--branch`, `--tag` and `--head-branch`.
- Use `push --tag v1.0` to check tag filters. With `--base`, choose the corresponding commit via `--head` if the tag differs from HEAD. A tag name describes the event and does not select a commit. Path filters do not apply to tag pushes.
- Pull requests need the destination `--branch` and the activity `--action`. The source `--head-branch` supplies the optional job context. The default activities are opened, synchronize and reopened.
- Manual paths are relative to the root and use forward slashes. Repeat `--file` for each changed path. Quote spaces, as in `--file "src/new file.ts"`. Omit drive letters, leading slashes and `./`. Omitting paths means the list is unknown. An empty Git diff is a known empty list.

### Commit messages and filenames

- The skip scanner recognizes the five documented bracketed instructions and a final `skip-checks: true` or `skip-checks:true` in a [Git trailer block](https://git-scm.com/docs/git-interpret-trailers) after two blank lines. Commit previews request UTF-8 from Git even when a user's log display uses a different encoding. The CLI never prints the commit message or changes the user's Git configuration.
- Use UTF-8 workflow filenames. A manual scan stops if decoding a workflow name would change its bytes. Use `--expect` to select a known UTF-8 filename exactly.

## Trigger filters

Supported filters include branches, tags, paths, their ignore variants and PR activity types. A ref and path filter must both match when both apply. A changed path qualifies if it passes the ordered rules. An ignore list blocks a change only when it covers every changed path.

Patterns support literal letters, numbers, spaces, dots, underscores, hyphens, @ signs and slashes, plus `*` inside a segment, `**` as a full segment and ordered `!` exclusions. A later positive pattern can include an excluded path again. Character classes, escapes and other glob operators are outside this subset. An unsupported pattern yields UNKNOWN when the preview needs it. A tag pattern cannot block a branch preview. An excluded PR activity or branch can decide a skip before path matching.

Line numbers are one-based. An exclusion can point to a specific list entry, while no matching include points to the filter key. For example, save the following as `.github/workflows/ci.yml` in a scratch project. A push to `main` changing only `docs/intro.md` gives the [JSON result below](#json-and-exit-status). Changing `src/index.ts` instead gives MATCH.

```yaml
on:
  push:
    paths: ["src/**"]
jobs:
  check:
    runs-on: ubuntu-latest
    steps: [{run: echo Checking}]
```

A push of over 1,000 commits bypasses path filters. When a path-dependent diff has more than 3,000 entries, the preview returns UNKNOWN because GitHub's ordering may differ. Renames count as a deletion and an addition. A server-side diff timeout, a new branch's special base selection or a synthetic merge can produce different results. Use an explicit list for a scenario that does not fit these assumptions.

## Job preview

Add `--jobs` to inspect matched workflows only. Each job ID appears once, without matrix expansion.

| Status | Meaning |
| --- | --- |
| ELIGIBLE | No supported condition prevents the job from starting. |
| CONDITIONAL | The job needs successful dependencies. |
| SKIP | The condition is false or a dependency is skipped under the default success requirement. |
| UNKNOWN | The condition needs runtime state, the syntax is unsupported or dependencies are invalid. |

The evaluator accepts booleans, standalone `success()` and `always()`, simple `==` or `!=` comparisons against single-quoted strings, and `startsWith(field, 'prefix')`. Double an apostrophe inside a string, as in `github.ref_name == 'it''s-demo'`. The expression wrapper is optional. It interprets these forms directly. It never evaluates JavaScript from a workflow.

Job IDs must start with an ASCII letter or underscore and contain only ASCII letters, digits, underscores and hyphens. Invalid IDs are reported as UNKNOWN with a null ID in JSON. A missing, malformed or cyclic dependency remains unresolved even under `always()`.

Available fields are `github.event_name`, push `github.ref`, `github.ref_name`, `github.ref_type` and PR `github.event.action`, `github.base_ref` and optional `github.head_ref`. A PR merge ref is not inferred. Compound expressions, secrets, outputs, matrices, step conditions and live approval or runner state are outside the preview.

## JSON and exit status

`--json` prints one JSON object on stdout. The v1 envelope retains `version` and `reports` and adds `input`. The example below uses manual mode with one changed path.

```json
{
  "version": 1,
  "input": { "mode": "manual", "event": "push", "files": 1 },
  "reports": [
    {
      "workflow": "ci.yml",
      "status": "SKIP",
      "reason": "paths excluded all changed files",
      "line": 3,
      "pendingRisk": true
    }
  ]
}
```

The input mode is manual, staged, two-dot, merge-base or demo. File counts can be null when not supplied. Push comparisons also report commit counts. A report line can be null when no YAML line applies. Job reports include id, status, line and reason. Treat reason text as human-readable. Use status for automation. `pendingRisk` is advisory and requires a separate check of repository settings.

| Exit | Interpretation |
| --- | --- |
| 0 | All requested previews are resolved. Intentional skips are allowed by default. |
| 1 | Invalid arguments, unavailable Git data or missing workflow. Diagnostics go to stderr. |
| 2 | At least one requested workflow or job is UNKNOWN. |
| 3 | The workflow selected by `--expect FILENAME` is skipped. This does not test the outcome of individual jobs. |

## Boundaries

Scan a trusted local snapshot. Do not edit it during a scan. Staged mode rechecks HEAD and index entries but cannot guarantee an atomic read. Scan limits are 256 workflow files, 1 MiB per file, 16 MiB of total YAML, 256 jobs per workflow and 100 patterns of up to 256 characters per filter. `--expect` selects an exact filename before the workflow count and content limits apply. Git still lists paths and checks the index for conflicts in staged mode.

Git commands have a 15-second timeout and a 16 MiB output limit per stream, with a small allowance for Git's batch headers when reading workflow blobs. Unsupported files and incomplete context can produce UNKNOWN. Git failures stop the preview. No complete workflow schema validation is attempted. The preview cannot infer merge conflicts on GitHub, run approvals, branch protection or runner availability.

## Verify a local build

From the WhySkipped checkout, run the following commands separately for Node.js 22 and 24. On Windows, use `npm.cmd` if PowerShell blocks `npm`. The dependency install may need registry access.

The [v0.2.0 macOS verification run](https://github.com/abdullahozguner/whyskipped-cli/actions/runs/52396126144) covered both Node versions on Apple Silicon (macOS 26.7.3) and Intel (macOS 15.8.3). Each job checked the demo, README examples, Unicode paths, symbolic links and the installed CLI in addition to the full suite.

```sh
git rev-parse HEAD
node -p "process.platform + ' ' + process.arch + ' ' + process.version"
git --version
npm ci --ignore-scripts --no-audit --no-fund
node --test --test-reporter=tap
node cli.mjs --demo --jobs
```

Check each exit code before continuing. Record the commit, platform, versions, test totals and demo outcome. Compare the demo with the [README example](../README.md). The Git tests create temporary repositories for Unicode paths, CRLF input, intent-to-add entries and commit message encoding. A passing CRLF fixture on Linux does not verify native Windows behavior.

### Check a local package

Run `npm pack --ignore-scripts` in the checkout. Inspect the archive with `tar -tf whyskipped-0.2.0.tgz`. Expect ten files including the manifest, five runtime modules, README, changelog, reference and MIT license. From a separate empty directory, substitute the absolute tarball path and run the following commands.

```sh
npm install --ignore-scripts --no-audit --no-fund --no-save "/path/to/whyskipped-0.2.0.tgz"
node node_modules/whyskipped/cli.mjs --demo --jobs --json
```

The local package includes the text documentation. View the logo, animation and community files in the [GitHub repository](https://github.com/abdullahozguner/whyskipped-cli).

Check the installed command too. Use `.\node_modules\.bin\whyskipped.cmd --version` in PowerShell or `./node_modules/.bin/whyskipped --version` in a POSIX shell. Expect `0.2.0`. Add `--offline` to npm install when both the pinned YAML package and its registry metadata are cached.

## GitHub references

- [Workflow syntax and Git diff comparisons](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax#git-diff-comparisons)
- [Events that trigger workflows](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#pull_request)
- [Skipping workflow runs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/skip-workflow-runs)
- [Expressions](https://docs.github.com/en/actions/reference/workflows-and-actions/expressions)
