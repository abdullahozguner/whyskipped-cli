import assert from 'node:assert/strict'
import test from 'node:test'
import { explain } from '../explain.mjs'

const input = { event: 'push', branch: 'main', files: ['src/index.js'] }
const preview = (yaml, ctx = {}) => explain(yaml, { ...input, ...ctx })
const filter = (str, ctx) => preview('on: {push: {' + str + '}}', ctx)
const tag = { tag: 'v1.0', branch: undefined }
for (const [name, pattern, ctx, status] of [
  ['tag ignores paths', 'tags: ["v*"], paths: ["docs/**"]', tag, 'MATCH'],
  ['tag exclusion', 'tags-ignore: ["v*"]', tag, 'SKIP'],
  ['branch only', 'branches: [main]', tag, 'SKIP'],
  ['branch and tag', 'branches: ["other"], tags: ["v*"]', tag, 'MATCH'],
  ['literal file named src', 'paths: ["src/**"]', { files: ['src'] }, 'SKIP'],
  ['match hidden files', 'paths: ["**/.gitignore"]', { files: ['.gitignore'] }, 'MATCH'],
  ['empty diff', 'paths-ignore: ["src/**"]', { files: [] }, 'SKIP'],
  ['includes after negative', 'branches: ["**","!main",main]', {}, 'MATCH'],
  ['negative only', 'paths: ["!src/**"]', {}, 'UNKNOWN'],
  ['non-string list', 'paths: [5]', {}, 'UNKNOWN'],
  ['Unicode literal', 'paths: ["内容/**"]', { files: ['内容/a.js'] }, 'MATCH'],
  ['empty tag patterns', 'tags: []', tag, 'UNKNOWN'],
  [
    '3000 file inclusive',
    'paths: ["src/**"]',
    { files: [...Array(2999).fill('a'), 'src/x'] },
    'MATCH',
  ],
  ['3001 file order unknown', 'paths: ["src/**"]', { files: Array(3001).fill('a') }, 'UNKNOWN'],
  ['1001 commits bypass path filtering', 'paths: ["ignored"]', { commitCount: 1001 }, 'MATCH'],
  [
    'branch still filters large pushes',
    'branches: [dev], paths: ["ignored"]',
    { commitCount: 1001 },
    'SKIP',
  ],
])
  test(name, () => assert.equal(filter(pattern, ctx).status, status))

test('negative pattern has its own line, without exposing paths', () => {
  const r = preview('on:\n  push:\n    paths:\n      - "src/**"\n      - "!src/private/**"', {
    files: ['src/private/secret.txt'],
  })
  assert.equal(r.line, 5)
  assert.equal(r.status, 'SKIP')
  assert.doesNotMatch(JSON.stringify(r), /private|secret/)
})
test('missing include points to the filter key', () => {
  const r = preview('on:\n  push:\n    paths:\n      - "app/**"')
  assert.equal(r.line, 3)
})
test('bad YAML reports the parser location without the source', () => {
  const r = preview('on: push\nname: test\nname: secret')
  assert.equal(r.status, 'UNKNOWN')
  assert.equal(r.line, 3)
  assert.doesNotMatch(JSON.stringify(r), /secret/)
})
test('commit marker blocks the workflow', () => {
  const r = preview('on: push', { skipCI: true })
  assert.equal(r.status, 'SKIP')
  assert.equal(r.pendingRisk, true)
  assert.equal(r.line, null)
})
test('job conditions and dependency propagation are distinct from trigger outcome', () => {
  const r = preview(
    `on: push
jobs:
  build:
    if: github.ref == 'refs/heads/dev'
  publish:
    needs: build
  audit:
    needs: build
    if: always()
  prod:
    if: startsWith(github.ref, 'REFS/HEADS/ma')
  dynamic:
    if: needs.build.outputs.secret
  wait:
    needs: dynamic
  check:
    needs: prod`,
    { jobs: true },
  )
  assert.equal(r.status, 'MATCH')
  assert.deepEqual(
    r.jobs.map((j) => j.status),
    ['SKIP', 'SKIP', 'ELIGIBLE', 'ELIGIBLE', 'UNKNOWN', 'UNKNOWN', 'CONDITIONAL'],
  )
  assert.equal(r.jobs[0].line, 4)
  assert.equal(r.jobs[1].line, 6)
  assert.doesNotMatch(JSON.stringify(r), /secret/)
})
test('base and head are separate for pull requests', () => {
  const r = preview(
    `on: pull_request
jobs:
  a:
    if: \${{ github.base_ref == 'main' }}
  b:
    if: github.head_ref == 'feature'
  c:
    if: github.ref == 'refs/heads/main'`,
    { jobs: true, event: 'pull_request', action: 'opened', headBranch: 'feature' },
  )
  assert.deepEqual(
    r.jobs.map((j) => j.status),
    ['ELIGIBLE', 'ELIGIBLE', 'UNKNOWN'],
  )
})
test('cyclic and missing job references never produce eligibility', () => {
  const r = preview('on: push\njobs: {a: {needs: b}, b: {needs: a}, c: {needs: missing}}', {
    jobs: true,
  })
  assert.ok(r.jobs.every((j) => j.status === 'UNKNOWN'))
})
test('always() cannot turn a dependency cycle into an eligible job', () => {
  const r = preview('on: push\njobs: {a: {needs: b, if: always()}, b: {needs: a}}', { jobs: true })
  assert.ok(r.jobs.every((j) => j.status === 'UNKNOWN'))
})
test('job checks respect case-insensitive string comparison and missing contexts', () => {
  const r = preview(
    `on: push
jobs:
  a: {if: "github.ref_name == 'MAIN'"}
  b: {if: "github.event_name != 'push'"}
  c: {if: "github.head_ref == 'main'"}
  d: {if: "github.ref_type == 'tag'"}
  e: {if: "github.event_name == 'push' && secrets.MISSING"}`,
    { jobs: true },
  )
  assert.deepEqual(
    r.jobs.map((j) => j.status),
    ['ELIGIBLE', 'SKIP', 'UNKNOWN', 'SKIP', 'UNKNOWN'],
  )
})
test('no jobs are evaluated when the workflow is skipped', () => {
  assert.equal(preview('on: pull_request\njobs: {test: {}}', { jobs: true }).jobs, undefined)
})

test('only the pushed ref needs a supported glob when both kinds are configured', () => {
  const branch = filter('branches: [main], tags: ["v[0-9]+"]')
  assert.equal(branch.status, 'MATCH')
  const release = filter('branches-ignore: ["release/[0-9]+"], tags: ["v*"]', tag)
  assert.equal(release.status, 'MATCH')
  assert.equal(filter('tags: ["v[0-9]+"]').status, 'SKIP')
  assert.equal(filter('tags: ["v[0-9]+"]', tag).status, 'UNKNOWN')
})

test('a definitive branch or PR activity exclusion precedes unsupported path globs', () => {
  const branch = preview('on:\n  push:\n    branches: [other]\n    paths: ["src/[0-9]+"]')
  assert.equal(branch.status, 'SKIP')
  assert.equal(branch.line, 3)
  const pr = preview('on:\n  pull_request:\n    types: [closed]\n    paths: ["test?.ts"]', {
    event: 'pull_request', action: 'opened',
  })
  assert.equal(pr.status, 'SKIP')
  assert.equal(pr.line, 3)
  assert.equal(pr.pendingRisk, false)
})

test('path syntax does not block a bypassed filter or a commit skip', () => {
  const paths = 'paths: ["src/[0-9]+"]'
  assert.equal(filter(paths, { commitCount: 1000 }).status, 'UNKNOWN')
  assert.equal(filter(paths, { commitCount: 1001 }).status, 'MATCH')
  assert.equal(filter(paths, { skipCI: true }).status, 'SKIP')
})

test('always() cannot bypass a malformed dependency, even indirectly', () => {
  const r = preview(
    'on: push\njobs: {a: null, b: {needs: a, if: always()}, c: {needs: b, if: always()}}',
    { jobs: true },
  )
  assert.deepEqual(r.jobs.map((job) => job.status), ['UNKNOWN', 'UNKNOWN', 'UNKNOWN'])
})

test('quoted comparisons and startsWith decode doubled apostrophes only', () => {
  const r = preview(
    `on: push
jobs:
  match: {if: "github.ref_name == 'it''s-demo'"}
  prefix: {if: "startsWith(github.ref, 'refs/heads/it''s')"}
  inverse: {if: "github.ref_name != 'it''s-demo'"}
  invalid: {if: "github.ref_name == 'it's-demo'"}
  compound: {if: "github.ref_name == 'it''s-demo' || true"}`,
    { branch: "it's-demo", jobs: true },
  )
  assert.deepEqual(
    r.jobs.map((job) => job.status),
    ['ELIGIBLE', 'ELIGIBLE', 'SKIP', 'UNKNOWN', 'UNKNOWN'],
  )
  assert.doesNotMatch(JSON.stringify(r), /it's-demo/)
})
