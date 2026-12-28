# WhySkipped

**Preview GitHub Actions triggers locally before you push.** WhySkipped reads your workflows and changes, then points to the YAML line that explains a match or a skip. It never runs the workflow.

A pull request changes only `docs/intro.md`. Your team requires the build check, but the workflow watches `src/**`. The check can stay pending. Would changing `src/app.ts` start the build? Would it also deploy?

## Quickstart

You need **Node.js 22 or newer**, npm and Git. Clone the project and run the built-in example from the checkout. The demo needs no repository of your own or GitHub token.

```sh
git clone --branch main https://github.com/abdullahozguner/whyskipped-cli.git
cd whyskipped-cli
npm ci --ignore-scripts --no-audit --no-fund
node cli.mjs --demo --jobs
```

```text
Changed docs/intro.md
SKIP  "build.yml":5  paths excluded all changed files
  If required, this check may stay pending.
Changed src/app.ts
MATCH  "build.yml":5  event and supported filters match
  ELIGIBLE  "test":10  no job condition
  SKIP  "deploy":15  if evaluated to false
Local preview only. No workflow steps ran.
```

Line 5 explains why the docs change misses the build. The source change qualifies for testing, but line 15 limits deployment to pushes. The demo shows both cases for a pull request targeting `main`.

Run from source or [install a locally packed archive](docs/reference.md#check-a-local-package). WhySkipped is not published to npm. In PowerShell, use `npm.cmd` if script execution is restricted.

## Preview your changes

Switch to the **root of the project you want to check**, where `.github/workflows/` lives. Replace `/path/to/whyskipped-cli` with your checkout path. Quote paths with spaces, including on Windows.

### Before committing

Preview a branch push using the Git index. Both the workflows and the changed paths come from what you staged. Unstaged edits and `git add -N` placeholders are excluded.

```sh
node "/path/to/whyskipped-cli/cli.mjs" --staged --jobs
```

### Compare commits

For a push, pass the previous branch tip as the base. Use `HEAD~1` for a single new commit on an existing branch.

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --base HEAD~1
```

For a pull request, name the **target** branch and the activity. This example compares the merge base of `origin/main` and `HEAD` with `HEAD`. Update your local `origin/main` first if needed. WhySkipped never fetches it.

```sh
node "/path/to/whyskipped-cli/cli.mjs" pull_request --branch main --action synchronize --base origin/main --jobs
```

### Try a change without committing it

Supply one `--file` per changed path to check the workflows on disk. Use forward slashes relative to the project root. Add `--json` for a [machine-readable report](docs/reference.md#json-and-exit-status).

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --branch main --file src/index.ts --file README.md --json
```

For a tag push, give the short tag name. Path filters do not apply. This checks the workflows on disk. To select a historical commit, also pass `--base REF --head refs/tags/v1.0`.

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --tag v1.0 --jobs
```

## Check a required workflow

If your team expects `ci.yml` to run, select it by exact filename. WhySkipped reads just that workflow and exits **3** if it would be skipped.

```sh
node "/path/to/whyskipped-cli/cli.mjs" --staged --expect ci.yml
```

| Result | What to check |
| --- | --- |
| `MATCH` | The supported trigger filters passed. Add `--jobs` to inspect job conditions and dependencies. |
| `SKIP` | Inspect the reported YAML line or check the commit message for a skip instruction. |
| `UNKNOWN` | Supply missing context or inspect the unsupported pattern, expression or workflow. |

A resolved preview exits **0** by default, including an ordinary skip. Invalid input exits **1**. An unresolved workflow or requested job exits **2**.

## Coverage and limits

- Check branch, tag and path filters, ordered exclusions, pull request activity types and [commit skip instructions](docs/reference.md#choose-a-snapshot).
- Inspect selected `if` expressions and `needs` dependencies. [Job previews](docs/reference.md#job-preview) cannot predict test results, expand matrices or resolve secrets.
- Only a [subset of GitHub's patterns](docs/reference.md#trigger-filters) is supported. Path-dependent comparisons over 3,000 entries can return `UNKNOWN`.
- A match cannot confirm a GitHub run, branch protection rules, approvals or runner availability. See the [scan limits](docs/reference.md#boundaries).

Use a trusted checkout. After setup, previews work offline without GitHub credentials. Reports can include workflow filenames and job IDs. Normal reports omit changed paths, branch names, expressions and commit bodies. Your shell may record command arguments.

## Compatibility

Tested with Node.js 22 and 24 on Windows x64, Ubuntu 24.04 x64 under WSL2, and [macOS on Apple Silicon and Intel](https://github.com/abdullahozguner/whyskipped-cli/actions/runs/52391662087).

Run `npm test` in the WhySkipped checkout to execute the test suite. See [local verification](docs/reference.md#verify-a-local-build) for package and platform checks.

[CLI reference](docs/reference.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
