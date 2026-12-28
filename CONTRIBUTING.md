# Contributing to WhySkipped

A tiny workflow and one changed path are often enough to reproduce a wrong prediction. Use invented data in a disposable directory. For anything sensitive, follow [Security and privacy](SECURITY.md).

## Reproduce a prediction

Save the [sample workflow](docs/reference.md#trigger-filters) as `.github/workflows/ci.yml` in an empty directory. Stay in that directory and replace the path to the CLI with your [source checkout](README.md#install-from-source).

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --branch main --file docs/intro.md --expect ci.yml
```

Expect `SKIP` at line 3 and exit code **3** because you explicitly expected this workflow to match. Change only the path and try again.

```sh
node "/path/to/whyskipped-cli/cli.mjs" push --branch main --file src/index.ts --expect ci.yml
```

Expect `MATCH` and exit code **0**. Neither command needs a real commit. If your case depends on Git history, describe which commits, staged files or unstaged edits are needed. For a pull request, include the target branch and activity.

[Report an incorrect prediction](https://github.com/abdullahozguner/whyskipped-cli/issues/new?template=prediction.md) or [report a CLI bug](https://github.com/abdullahozguner/whyskipped-cli/issues/new?template=bug.md). Separate what GitHub actually did from what you expected it to do.

## Make and test a change

Use Node.js 22 or 24, npm and Git. From the WhySkipped source root, run the following commands. Use `npm.cmd` in PowerShell if needed.

```sh
node --version
git --version
npm ci --ignore-scripts --no-audit --no-fund
npm test
node cli.mjs --demo --jobs
```

- Start a fix with a failing example. Cover both sides of a filter or condition. For Git behavior, use a temporary repository like those in [the repository tests](test/repository.test.mjs).
- Keep previews local and read-only. Do not run user workflows, fetch refs or expose expressions and commit messages in diagnostics.
- Check text, [JSON and exit codes](docs/reference.md#json-and-exit-status) together. Keep examples and messages in English.
- For documentation changes, compare the demo with the [README transcript](README.md#quickstart). The tests and [package check](.github/scripts/verify-package.mjs) also rely on the six project examples. Preserve their coverage.

Open a focused pull request with the before and after behavior, commands, versions and any untested platforms. Follow the [local package check](docs/reference.md#check-a-local-package) for changes to the launcher or package contents. The [macOS workflow](https://github.com/abdullahozguner/whyskipped-cli/actions/workflows/verify-macos.yml) runs manually on public `main`. It does not run on pull requests.
