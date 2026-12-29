<p align="center">
  <img src="docs/logo.svg" width="76" height="76" alt="WhySkipped logo">
</p>
<h1 align="center">WhySkipped</h1>
<p align="center"><strong>See which GitHub Actions workflows and jobs could be skipped before you push.</strong></p>

<p align="center">
  <a href="https://github.com/abdullahozguner/whyskipped-cli/actions/workflows/verify-macos.yml"><img src="https://github.com/abdullahozguner/whyskipped-cli/actions/workflows/verify-macos.yml/badge.svg?branch=main&amp;event=workflow_dispatch" alt="Manual macOS verification on main"></a>
  <a href="https://github.com/abdullahozguner/whyskipped-cli/releases/tag/v0.2.0"><img src="https://img.shields.io/badge/release-v0.2.0-7146c8" alt="Release v0.2.0"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/Node.js-22%2B-37465c" alt="Node.js 22 or newer"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-37465c" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#quickstart">Try the demo</a> · <a href="#preview-your-changes">Examples</a> · <a href="docs/reference.md">Docs</a> · <a href="#feedback">Feedback</a>
</p>

A docs-only pull request can leave a required build **Pending**. WhySkipped reads your local workflow and points to **`build.yml:5`**. Only `src/**` matches.

<p align="center">
  <img src="docs/demo.gif" width="680" alt="A docs change skips the build at line 5. A change to src/app.ts matches, but line 15 skips deploy because the event is a pull request.">
</p>

## Quickstart

With **Node.js 22+, npm and Git**, try the demo in a trusted directory or [clone the project](#install-from-source). This command downloads the [v0.2.0 source archive](https://github.com/abdullahozguner/whyskipped-cli/releases/tag/v0.2.0) from GitHub into the npm cache. WhySkipped is not published to npm.

```sh
npx --yes --ignore-scripts https://github.com/abdullahozguner/whyskipped-cli/archive/refs/tags/v0.2.0.tar.gz --demo --jobs
```

Changing `src/app.ts` makes the build match. The `test` job is eligible, but `deploy` requires a push. The demo simulates a pull request targeting `main`. It needs no repository or token and runs no workflow steps.

<details>
<summary>Read the terminal output and the two deciding lines</summary>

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

The animation pairs this output with two lines from the built-in `build.yml`. Line 5 sets `paths: ["src/**"]`. Line 15 checks `if: github.event_name == 'push'`. The CLI reports the line numbers and keeps the expressions out of its output.

</details>

### Try it in your repository

From the root of a trusted Git repository, **preview a push** using staged changes and staged workflow definitions. No token or global install is needed.

```sh
npx --yes --ignore-scripts https://github.com/abdullahozguner/whyskipped-cli/archive/refs/tags/v0.2.0.tar.gz --staged --jobs
```

`SKIP` identifies a blocking rule. `MATCH` means the supported trigger filters pass. `UNKNOWN` means the preview could not decide. GitHub still determines the actual run.

## Install from source

Clone the project for regular use. In PowerShell, use `npx.cmd` or `npm.cmd` if script execution is restricted.

```sh
git clone --branch main https://github.com/abdullahozguner/whyskipped-cli.git
cd whyskipped-cli
npm ci --ignore-scripts --no-audit --no-fund
node cli.mjs --demo --jobs
```

After setup, previews work offline. You can also [install a locally packed archive](docs/reference.md#check-a-local-package).

## Preview your changes

Run these commands from the **root of the project you want to check**, where `.github/workflows/` lives. Replace `/path/to/whyskipped-cli` with the path to your WhySkipped checkout. Keep the quotes for paths with spaces.

### Before committing

Preview a push using the Git index. WhySkipped reads both the changed paths and the workflow definitions you staged. It ignores unstaged edits and intent-to-add placeholders.

```sh
node "/path/to/whyskipped-cli/cli.mjs" --staged --jobs
```

### Compare commits

For a push, pass the previous branch tip as the base. Use `HEAD~1` for one new commit on an existing branch.

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --base HEAD~1
```

For a pull request, name the **target** branch and activity. This compares the merge base of `origin/main` and `HEAD` with `HEAD`. Update your local `origin/main` first if needed. WhySkipped never fetches it.

```sh
node "/path/to/whyskipped-cli/cli.mjs" pull_request --branch main --action synchronize --base origin/main --jobs
```

### Try a change without committing it

Supply one `--file` per path to check the workflows on disk. Use forward slashes relative to the project root. Add `--json` for a [machine-readable report](docs/reference.md#json-and-exit-status).

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --branch main --file src/index.ts --file README.md --json
```

For a tag push, supply the short tag name. Path filters do not apply. This example reads the workflows on disk. To select a historical commit, also pass `--base REF --head refs/tags/v1.0`.

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --tag v1.0 --jobs
```

## Check a required workflow

Select the exact filename with `--expect`. WhySkipped checks just that workflow and exits **3** if it would be skipped.

```sh
node "/path/to/whyskipped-cli/cli.mjs" --staged --expect ci.yml
```

| Result | What to check |
| --- | --- |
| `MATCH` | The supported trigger filters passed. Use `--jobs` to inspect conditions and dependencies. |
| `SKIP` | Check the reported YAML line or look for a [commit skip instruction](docs/reference.md#choose-a-snapshot). |
| `UNKNOWN` | Supply missing context or inspect the unsupported pattern, expression or workflow. |

A resolved preview exits **0** by default, including an ordinary skip. Invalid input exits **1**. An unresolved workflow or requested job exits **2**.

## Coverage and limits

- Check branches, tags, paths, ordered exclusions and pull request activity types. Only a [subset of GitHub’s patterns](docs/reference.md#trigger-filters) is supported. Path-dependent comparisons over 3,000 entries can return `UNKNOWN`.
- Inspect selected `if` expressions and `needs` dependencies. [Job previews](docs/reference.md#job-preview) cannot predict test results, expand matrices or resolve secrets.
- A match cannot confirm an actual run, branch protection rules, approvals or runner availability. See the [scan limits](docs/reference.md#boundaries).

Use a trusted checkout. Reports can include workflow filenames and job IDs. Normal reports omit changed paths, branch names, expressions and commit bodies. Your shell may record arguments. See [Security and privacy](SECURITY.md).

## Compatibility

Version 0.2.0 passed 105 tests per configuration on Node.js 22 and 24 on Windows x64, Ubuntu 24.04 x64 under WSL2 and [macOS on Apple Silicon and Intel](https://github.com/abdullahozguner/whyskipped-cli/actions/runs/52396126144). The macOS badge shows the latest manual run on `main`.

[CLI reference](docs/reference.md) · [Local verification](docs/reference.md#verify-a-local-build) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)

## Feedback

Did the reported line explain the skipped check? [Share feedback](https://github.com/abdullahozguner/whyskipped-cli/issues/new?template=feedback.md), [report an incorrect prediction](https://github.com/abdullahozguner/whyskipped-cli/issues/new?template=prediction.md) or [report a bug](https://github.com/abdullahozguner/whyskipped-cli/issues/new?template=bug.md).

Use a small fictional workflow and invented paths. Keep real logs and credentials private. See [Contributing](CONTRIBUTING.md) for a reproducible example and [Security](SECURITY.md) for sensitive reports.
