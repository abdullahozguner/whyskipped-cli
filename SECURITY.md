# Security and privacy

## Report a security issue privately

Stop using the affected version if a preview runs workflow code, changes your working tree or Git index, discloses unexpected data or contacts a remote service.

Use **Report a vulnerability** under [Security advisories](https://github.com/abdullahozguner/whyskipped-cli/security/advisories) if the option is available. Otherwise, use an existing private channel with the maintainer. If you have no private channel, open an issue asking only for a private reporting method. Wait for that channel before sharing any details.

In private, include the WhySkipped version or commit, OS, Node.js and Git versions, the affected input mode and a minimal example with invented data. Describe the impact. Do not attach real workflow files, logs, tokens or repository archives.

## What a preview reads

- Manual previews read workflow YAML from disk. Staged previews read the index. Commit comparisons read Git history, including commit messages for skip instructions.
- WhySkipped evaluates a [limited set of conditions](docs/reference.md#job-preview) locally. It does not run workflow steps or need a GitHub token. Downloading source and installing dependencies can require network access.
- Use a trusted checkout, Git configuration and toolchain. A preview cannot establish that a workflow is safe to run.

## Before sharing a result

Reports can contain workflow filenames, job IDs and line numbers. Your shell history can contain branch names, paths and other arguments. Reproduce a problem with fictional names in a disposable directory. Review text and JSON before sharing them. Keep the original output, screenshots and Git data private.

For an ordinary filter mismatch, use the [incorrect prediction template](https://github.com/abdullahozguner/whyskipped-cli/issues/new?template=prediction.md).
