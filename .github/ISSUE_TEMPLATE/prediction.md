---
name: Incorrect prediction
about: Explain a surprising MATCH, SKIP, UNKNOWN or job decision
title: "[Prediction] "
---

Use a fictional workflow and invented paths. For sensitive issues, follow [Security](https://github.com/abdullahozguner/whyskipped-cli/security/policy).

## Which decision looks wrong?

Give the workflow or job status, reason, YAML line and exit code. What did you expect? If you observed a GitHub run, describe the outcome separately. Distinguish a skipped workflow from a skipped job.

## Minimal example

- Event and ref, including the target branch and activity for a pull request
- Preview command and changed paths
- Workflow snippet with the relevant filters in order, or the job's `if` and `needs`
- Snapshot used (on disk, staged or committed) and any difference between the index and working tree

If commit skip instructions matter, describe the marker and blank lines with invented text. Never paste real commit messages, private links, logs or credentials.

## Environment

Include the WhySkipped version or commit, OS, Node.js version and Git version.
