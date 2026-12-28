#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { explain } from './explain.mjs'
import { InputError, snapshot } from './repository.mjs'

const version = JSON.parse(readFileSync(new URL('package.json', import.meta.url))).version
const usage = `WhySkipped ${version} | Preview GitHub Actions locally

  whyskipped --demo --jobs
  whyskipped --staged
  whyskipped push --base HEAD~1 --jobs
  whyskipped push --tag v1.0 --base HEAD~1
  whyskipped pull_request --branch main --action synchronize --base origin/main
  whyskipped push --branch main --file src/index.ts --file README.md --json

Run at the project root. Choose one source of changes.
  --staged       Preview the Git index as a branch push, before committing.
  --base REF     Compare commits. Use --head REF to override HEAD.
  --file PATH    Repeat for each repository-relative path. Use / even on Windows.

Use short branch and tag names. The Git modes infer the current branch for
a push at HEAD. A tag describes the event only and bypasses path filters.
  --branch NAME  Pushed branch or pull request target.
  --tag NAME     Pushed tag. Use --head REF to select its commit with --base.
  --action TYPE  Pull request activity, e.g. opened or synchronize.
  --head-branch NAME  Pull request source for github.head_ref.
  --expect FILE  Check only this workflow and exit 3 if skipped.
  --jobs         Also preview a subset of job conditions and dependencies.
  --json         Print a versioned JSON report.
  --version      Show the installed version.
  --help         Show usage. Previews run locally without network access.
Exit 0 resolved, 1 input error, 2 incomplete preview, 3 expected workflow skipped.`

const flag = { type: 'boolean' },
  str = { type: 'string' }
function parse() {
  const {
    values: o,
    positionals,
    tokens,
  } = parseArgs({
    allowPositionals: true,
    tokens: true,
    options: {
      help: flag,
      version: flag,
      demo: flag,
      json: flag,
      staged: flag,
      jobs: flag,
      branch: str,
      action: str,
      expect: str,
      base: str,
      head: str,
      tag: str,
      'head-branch': str,
      file: { ...str, multiple: true },
    },
  })
  const seen = new Set()
  for (const t of tokens) {
    if (t.kind !== 'option') continue
    if (t.name !== 'file' && seen.has(t.name))
      throw new InputError('Specify each option once, except --file.')
    if (t.value === '') throw new InputError('Expected a non-empty value.')
    seen.add(t.name)
  }
  const [event = o.staged ? 'push' : undefined] = positionals
  if (o.help || o.version) return { o }
  if (o.demo) {
    if (positionals.length || [...seen].some((k) => !['demo', 'jobs', 'json'].includes(k)))
      throw new InputError('Use --demo alone or with --jobs and --json.')
    return { o }
  }
  if (positionals.length > 1 || !['push', 'pull_request'].includes(event))
    throw new InputError('Choose push or pull_request. See --help.')
  if ([o.file, o.staged, o.base].filter(Boolean).length > 1)
    throw new InputError('Choose only one of --file, --staged or --base.')
  if ([o.branch, o.tag, o['head-branch']].some((name) => name?.startsWith('refs/')))
    throw new InputError('Use short names for branches and tags, such as main or v1.0.')
  if (o.head && !o.base) throw new InputError('--head requires --base.')
  if (o.branch && o.tag) throw new InputError('Use --branch or --tag, not both.')
  if (o.staged && (o.tag || event !== 'push'))
    throw new InputError('Use --staged for branch pushes only.')
  if (event === 'pull_request') {
    if (!o.action || !o.branch || o.tag)
      throw new InputError('A pull request needs --branch TARGET and --action TYPE.')
  } else {
    if (o.action || o['head-branch'])
      throw new InputError('--action and --head-branch apply to pull requests.')
    if (!o.tag && !o.branch && ((!o.staged && !o.base) || o.head))
      throw new InputError('Specify the pushed --branch or --tag.')
  }
  if (
    o.file?.some(
      (f) =>
        /^[a-z]:/i.test(f) ||
        f.includes('\\') ||
        f.split('/').some((part) => ['', '.', '..'].includes(part)),
    )
  )
    throw new InputError('Use repository-relative paths with forward slashes.')
  return { o, event }
}

function preview(o, event) {
  if (o.demo) {
    const source = `name: Build
on:
  pull_request:
    branches: [main]
    paths: ["src/**"]
  push:
    branches: [main]
    paths: ["src/**"]
jobs:
  test:
    runs-on: ubuntu-latest
    steps: [{run: echo Testing}]
  deploy:
    needs: test
    if: github.event_name == 'push'
    runs-on: ubuntu-latest
    steps: [{run: echo Deploying}]
`
    return {
      input: { mode: 'demo', event: 'pull_request' },
      reports: ['docs/intro.md', 'src/app.ts'].map((file) => ({
        workflow: 'build.yml',
        example: file,
        ...explain(source, {
          event: 'pull_request',
          action: 'synchronize',
          branch: 'main',
          files: [file],
          jobs: o.jobs,
        }),
      })),
    }
  }
  const { workflows, mode, ...data } = snapshot(o, event)
  const ctx = {
    ...data,
    event,
    jobs: o.jobs,
    tag: o.tag,
    action: o.action,
    headBranch: o['head-branch'],
  }
  const input = { mode, event, files: ctx.files?.length ?? null, commits: ctx.commitCount }
  const reports = workflows.map(({ workflow, source }) => ({
    workflow,
    ...(source === null
      ? {
          status: 'UNKNOWN',
          reason: 'expected a UTF-8 regular file up to 1 MiB',
          line: null,
          pendingRisk: false,
        }
      : explain(source, ctx)),
  }))
  return { input, reports }
}

const label = (name, line) =>
  JSON.stringify(name).replace(
    /[\u007f-\u009f\u2028-\u202e\u2066-\u2069]/gu,
    (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
  ) + (line ? ':' + line : '')
function run() {
  const { o, event } = parse()
  if (o.help) return console.log(usage)
  if (o.version) return console.log(version)
  const { input, reports } = preview(o, event)
  if (reports.some((r) => r.status === 'UNKNOWN' || r.jobs?.some((j) => j.status === 'UNKNOWN')))
    process.exitCode = 2
  if (o.expect && reports[0].status === 'SKIP') process.exitCode = 3
  if (o.json) return console.log(JSON.stringify({ version: 1, input, reports }))
  if (input.mode !== 'demo')
    console.log(
      input.event + ' | ' + input.mode + ' | ' + (input.files ?? 'unknown') + ' changed paths',
    )
  for (const r of reports) {
    if (r.example) console.log('Changed ' + r.example)
    console.log(r.status + '  ' + label(r.workflow, r.line) + '  ' + r.reason)
    if (r.pendingRisk) console.log('  If required, this check may stay pending.')
    for (const job of r.jobs ?? [])
      console.log('  ' + job.status + '  ' + label(job.id ?? '<jobs>', job.line) + '  ' + job.reason)
  }
  console.log('Local preview only. No workflow steps ran.')
}
try {
  run()
} catch (error) {
  console.error(
    error instanceof InputError
      ? error.message
      : error.code?.startsWith('ERR_PARSE_ARGS')
        ? 'Invalid arguments. See --help.'
        : 'Cannot read the snapshot. Check Git and .github/workflows at the project root.',
  )
  process.exitCode = 1
}
