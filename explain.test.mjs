import test from 'node:test'
import assert from 'node:assert/strict'
import { explain } from './explain.mjs'

const pr = { event: 'pull_request', branch: 'main', action: 'synchronize', files: ['src/api/a.ts'] }
const check = (source, change = {}) => explain(source, { ...pr, ...change })
const config =
  'on:\n  pull_request:\n    branches: [main]\n    paths: ["src/**", "!src/docs/**", "src/docs/api/**"]\n'
for (const [name, source, change, status] of [
  ['scalar event', 'on: push', {}, 'SKIP'],
  ['array and quoted key', '"on": [push, pull_request]', {}, 'MATCH'],
  ['YAML 1.2 event key', 'on: {pull_request: null}', {}, 'MATCH'],
  ['positive path', config, {}, 'MATCH'],
  ['wrong base branch', config, { branch: 'dev' }, 'SKIP'],
  ['exclude', config, { files: ['src/docs/a.md'] }, 'SKIP'],
  ['re-include', config, { files: ['src/docs/api/test.md'] }, 'MATCH'],
  ['any included path suffices', config, { files: ['docs/a.md', 'src/a.js'] }, 'MATCH'],
  [
    'ignored-only change',
    'on: {pull_request: {paths-ignore: ["docs/**"]}}',
    { files: ['docs/a.md'] },
    'SKIP',
  ],
  [
    'ignore filter mixed',
    'on: {pull_request: {paths-ignore: ["docs/**"]}}',
    { files: ['docs/a', 'index.js'] },
    'MATCH',
  ],
  ['default types', 'on: pull_request', { action: 'closed' }, 'SKIP'],
  ['explicit types', 'on: {pull_request: {types: [closed]}}', { action: 'closed' }, 'MATCH'],
  ['tag-only push', 'on: {push: {tags: ["v*"]}}', { event: 'push' }, 'SKIP'],
  [
    'single star does not cross slash',
    'on: {pull_request: {branches: ["release/*"]}}',
    { branch: 'release/v1/next' },
    'SKIP',
  ],
  [
    'double star includes root',
    'on: {pull_request: {paths: ["**/*.ts"]}}',
    { files: ['index.ts'] },
    'MATCH',
  ],
  [
    'dot files',
    'on: {pull_request: {paths: ["**/*.yml"]}}',
    { files: ['.github/workflows/ci.yml'] },
    'MATCH',
  ],
  ['missing file list', config, { files: undefined }, 'UNKNOWN'],
  ['301 files are within the filter window', config, { files: Array(301).fill('a') }, 'SKIP'],
  ['unsupported syntax', 'on: {pull_request: {branches: ["ma[in]+"]}}', {}, 'UNKNOWN'],
  ['conflicting filters', 'on: {pull_request: {paths: [a], paths-ignore: [b]}}', {}, 'UNKNOWN'],
  ['invalid YAML', 'on: [', {}, 'UNKNOWN'],
  ['duplicate triggers', 'on: push\non: pull_request', {}, 'UNKNOWN'],
  ['no untrusted expressions', 'on: {pull_request: {paths: ["${{ secrets.X }}"]}}', {}, 'UNKNOWN'],
])
  test(name, () => assert.equal(check(source, change).status, status))
test('reports the precise filter line', () => {
  const result = check(config, { files: ['docs/intro.md'] })
  assert.equal(result.line, 4)
  assert.match(result.reason, /paths/)
  assert.equal(result.pendingRisk, true)
})
