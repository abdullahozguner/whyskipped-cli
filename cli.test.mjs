import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'whyskipped-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const dir = join(cwd, '.github', 'workflows')
  mkdirSync(dir, { recursive: true })
  const write = (name, yaml) => writeFileSync(join(dir, name), yaml)
  const run = (...args) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('cli.mjs', import.meta.url)), ...args], {
      cwd,
      encoding: 'utf8',
    })
  return { cwd, write, run }
}
test('demo works from an empty project', (t) => {
  const r = fixture(t).run('--demo')
  assert.equal(r.status, 0)
  assert.match(r.stdout, /SKIP.*:5.*paths[^]*MATCH/)
})
test('the demo matches the README example including job and filter evidence', (t) => {
  const { run } = fixture(t)
  const r = run('--demo', '--jobs')
  assert.equal(r.status, 0)
  assert.equal(r.stderr, '')
  const readme = readFileSync(new URL('README.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  assert.equal(r.stdout.replaceAll('\r\n', '\n'), readme.split('```text\n')[1].split('```')[0])
  const json = run('--demo', '--jobs', '--json')
  assert.equal(json.status, 0)
  const [docs, src] = JSON.parse(json.stdout).reports
  assert.equal(docs.status, 'SKIP')
  assert.equal(docs.pendingRisk, true)
  assert.equal(src.status, 'MATCH')
  assert.deepEqual(src.jobs.map((j) => j.status), ['ELIGIBLE', 'SKIP'])
})
test('multiple workflows, changed files and no execution', (t) => {
  const { cwd, write, run } = fixture(t)
  write('z.yml', 'on: push\njobs: {build: {steps: [{run: "touch leaked"}]}}')
  write('a.yaml', 'on: {push: {paths: ["src/**"]}}')
  const r = run('push', '--branch', 'main', '--file', 'a.md', '--file', 'src/code.js', '--json')
  assert.equal(r.status, 0)
  assert.deepEqual(
    JSON.parse(r.stdout).reports.map((x) => [x.workflow, x.status]),
    [
      ['a.yaml', 'MATCH'],
      ['z.yml', 'MATCH'],
    ],
  )
  assert.deepEqual(readdirSync(cwd), ['.github'])
})
test('incomplete evidence exits 2 without revealing source', (t) => {
  const { write, run } = fixture(t)
  write('ci.yml', 'on: {push: {paths: ["private/**"]}}')
  const r = run('push', '--branch', 'main', '--json')
  assert.equal(r.status, 2)
  assert.equal(JSON.parse(r.stdout).reports[0].status, 'UNKNOWN')
  assert.doesNotMatch(r.stdout, /private/)
})
test('invalid request and missing workflows exit 1', (t) => {
  const { run } = fixture(t)
  assert.equal(run('pull_request', '--branch', 'main').status, 1)
  assert.equal(run('push', '--branch', 'main').status, 1)
})

test('manual paths reject Windows drive prefixes without disclosing the argument', (t) => {
  const { write, run } = fixture(t)
  write('ci.yml', 'on: {push: {paths: ["src/**"]}}')
  for (const path of ['C:/private/src/a', 'd:private.txt', 'C:\\private', '//host/private']) {
    const r = run('push', '--branch', 'main', '--file', path, '--json')
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, /repository-relative/)
    assert.doesNotMatch(r.stderr, /private/)
  }
  const r = run('push', '--branch', 'main', '--file', 'src/東京 résumé.ts', '--json')
  assert.equal(r.status, 0)
  assert.equal(JSON.parse(r.stdout).reports[0].status, 'MATCH')
})

test('the packaged command starts with a portable LF shebang', () => {
  const source = readFileSync(new URL('cli.mjs', import.meta.url), 'utf8')
  assert.ok(source.startsWith('#!/usr/bin/env node\n'))
})

test('manual scans never substitute a different file for an invalid UTF-8 name', (t) => {
  const { cwd, write, run } = fixture(t)
  const name = 'example-\ufffd.yml'
  write(name, 'on: push')
  const args = ['push', '--branch', 'main', '--json']
  const selected = () => run(...args, '--expect', name)
  assert.equal(JSON.parse(selected().stdout).reports[0].status, 'MATCH')
  // Linux permits raw bytes that cannot be represented as Unicode filenames.
  if (process.platform === 'linux') {
    const invalid = Buffer.concat([
      Buffer.from(join(cwd, '.github', 'workflows', 'example-')),
      Buffer.from([0xff]),
      Buffer.from('.yml'),
    ])
    writeFileSync(invalid, 'on: pull_request')
    const all = run(...args)
    assert.equal(all.status, 1)
    assert.equal(all.stdout, '')
    assert.match(all.stderr, /UTF-8/)
    assert.doesNotMatch(all.stderr, /example-/)
    assert.equal(JSON.parse(selected().stdout).reports[0].status, 'MATCH')
  }
})

test('--expect limits manual scans to the named file before applying scan limits', (t) => {
  const { write, run } = fixture(t)
  write('ci.yml', 'on: push')
  for (let i = 0; i < 256; i++) write('other-' + i + '.yml', 'on: [')
  const all = run('push', '--branch', 'main')
  assert.equal(all.status, 1)
  assert.match(all.stderr, /256 workflows/)
  const one = run('push', '--branch', 'main', '--expect', 'ci.yml', '--json')
  assert.equal(one.status, 0)
  assert.deepEqual(JSON.parse(one.stdout).reports.map((r) => r.workflow), ['ci.yml'])
  assert.equal(run('push', '--branch', 'main', '--expect', '../ci.yml').status, 1)
})

test('a missing manual workflow directory gives a local, actionable diagnostic', (t) => {
  const { cwd, run } = fixture(t)
  rmSync(join(cwd, '.github', 'workflows'), { recursive: true })
  const r = run('push', '--branch', 'main')
  assert.equal(r.status, 1)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /No YAML workflows in \.github\/workflows/)
  assert.ok(!r.stderr.includes(cwd))
})

test('collection keys cannot leak YAML to parser warnings or reports', (t) => {
  const { write, run } = fixture(t)
  write('trigger.yml', 'on:\n  ? [SENSITIVE_MARKER, value]\n  : {}')
  write('jobs.yml', 'on: push\njobs: {build: {env: { ? [SENSITIVE_MARKER, value] : x }}}')
  const r = run('push', '--branch', 'main', '--jobs', '--json')
  assert.equal(r.stderr, '')
  assert.doesNotMatch(r.stdout, /SENSITIVE_MARKER/)
  assert.equal(r.status, 2)
  assert.ok(JSON.parse(r.stdout).reports.every((w) => w.status === 'UNKNOWN'))
})

test('malformed job IDs are redacted in text and JSON and invalidate dependents', (t) => {
  const { write, run } = fixture(t)
  write('ci.yml', `on: push
jobs:
  "\${{ secrets.SENSITIVE_MARKER }}": {}
  next: {needs: "\${{ secrets.SENSITIVE_MARKER }}", if: always()}
  123: {}
  _valid-name_1: {}`)
  const args = ['push', '--branch', 'main', '--jobs']
  for (const format of [[], ['--json']]) {
    const r = run(...args, ...format)
    assert.doesNotMatch(r.stdout + r.stderr, /SENSITIVE_MARKER/)
    assert.equal(r.status, 2)
    assert.equal(r.stderr, '')
    if (format.length) {
      const [report] = JSON.parse(r.stdout).reports
      assert.equal(report.status, 'MATCH')
      assert.deepEqual(
        report.jobs
          .toSorted((a, b) => a.line - b.line)
          .map(({ id, status, line }) => [id, status, line]),
        [
          [null, 'UNKNOWN', 3],
          ['next', 'UNKNOWN', 4],
          [null, 'UNKNOWN', 5],
          ['_valid-name_1', 'ELIGIBLE', 6],
        ],
      )
    }
  }
})
