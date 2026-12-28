import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  rmSync,
  mkdirSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs'

const cli = fileURLToPath(new URL('../cli.mjs', import.meta.url))
const workflow = '.github/workflows/check.yml'
const policy = `name: Build
on:
  push:
    branches: [main]
    paths: ["src/**"]
  pull_request:
    branches: [main]
    paths: ["src/**"]
jobs:
  test:
    runs-on: ubuntu-latest
    steps: [{run: echo}]
`
function repo(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'preview test '))
  t.after(() => rmSync(cwd, { force: true, recursive: true }))
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
  }
  for (const k of Object.keys(env))
    if (k.startsWith('GIT_') && !['GIT_CONFIG_NOSYSTEM', 'GIT_CONFIG_GLOBAL'].includes(k))
      delete env[k]
  const git = (...args) =>
    execFileSync('git', args, {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()
  const write = (path, data = 'hello') => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), data)
  }
  const commit = (message = 'sample') => {
    git('add', '.')
    git('commit', '--cleanup=verbatim', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  const run = (...args) =>
    spawnSync(process.execPath, [cli, ...args, '--json'], { env, cwd, encoding: 'utf8' })
  const ok = (...args) => {
    const r = run(...args)
    assert.equal(r.status, 0, r.stderr + r.stdout)
    return JSON.parse(r.stdout)
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.invalid')
  write(workflow, policy)
  write('src/base.ts')
  const base = commit()
  return { cwd, env, git, write, commit, run, ok, base }
}
test('staged mode uses the index for both workflows and paths and makes no writes', (t) => {
  const { cwd, write, git, ok } = repo(t)
  write('src/私 file.ts')
  git('add', '.')
  write(workflow, 'on: schedule')
  const index = () => readFileSync(join(cwd, '.git', 'index'))
  const before = index()
  const report = ok('--staged', '--jobs')
  assert.deepEqual(index(), before)
  assert.equal(report.reports[0].status, 'MATCH')
  assert.equal(report.reports[0].jobs[0].status, 'ELIGIBLE')
  assert.equal(report.input.files, 1)
  assert.doesNotMatch(JSON.stringify(report), /私|file.ts/)
})
test('a staged policy can differ from both the previous commit and the working copy', (t) => {
  const { write, git, ok } = repo(t)
  write(workflow, 'on: push')
  git('add', workflow)
  write(workflow, 'on: pull_request')
  assert.equal(ok('push', '--staged').reports[0].status, 'MATCH')
})
test('a staged rename counts removal of the old path', (t) => {
  const { cwd, git, ok } = repo(t)
  renameSync(join(cwd, 'src/base.ts'), join(cwd, 'other.ts'))
  git('add', '-A')
  assert.equal(ok('--staged').reports[0].status, 'MATCH')
})
test('two-dot pushes and three-dot pull requests differ after the base moves', (t) => {
  const { git, write, commit, ok } = repo(t)
  git('switch', '-qc', 'topic')
  write('readme.md')
  commit()
  git('switch', '-q', 'main')
  write('src/new.ts')
  commit()
  git('switch', '-q', 'topic')
  assert.equal(ok('push', '--branch', 'main', '--base', 'main').reports[0].status, 'MATCH')
  const r = ok('pull_request', '--branch', 'main', '--action', 'synchronize', '--base', 'main')
  assert.equal(r.reports[0].status, 'SKIP')
  assert.equal(r.input.files, 1)
})
test('a historical head loads the workflow at that head', (t) => {
  const { write, commit, base, ok } = repo(t)
  write('src/x')
  const end = commit()
  write(workflow, 'on: schedule')
  commit()
  assert.equal(
    ok('push', '--base', base, '--head', end, '--branch', 'main').reports[0].status,
    'MATCH',
  )
})
test('only a PR head marker skips a PR, any pushed message skips a push', (t) => {
  const { write, commit, base, ok } = repo(t)
  write('src/one')
  commit('sensitive text [skip ci]')
  write('src/two')
  commit()
  const r = ok('push', '--base', base)
  assert.equal(r.reports[0].status, 'SKIP')
  assert.doesNotMatch(JSON.stringify(r), /sensitive/)
  assert.equal(
    ok('pull_request', '--branch', 'main', '--action', 'opened', '--base', base).reports[0].status,
    'MATCH',
  )
})
test('a valid skip trailer is recognized', (t) => {
  const { write, commit, base, ok } = repo(t)
  write('src/change')
  commit('message\n\n\nskip-checks: true')
  assert.equal(ok('push', '--base', base).reports[0].status, 'SKIP')
})

for (const [key, value, ending, expected] of [
  ['core.commentChar', 's', 'skip-checks: true', 'SKIP'],
  ['core.commentString', 'skip-', 'skip-checks: true', 'SKIP'],
  ['core.commentChar', 'T', 'This is ordinary prose.\nskip-checks: true', 'MATCH'],
]) {
  test('skip trailers are independent of ' + key + '=' + value + ' for pushes and PRs', (t) => {
    const { write, commit, base, run, env, git } = repo(t)
    write('src/change')
    const head = commit('Change source\n\n\n' + ending)
    const previews = () => {
      const args = ['--base', base, '--expect', 'check.yml']
      return [
        run('push', ...args),
        run('pull_request', '--branch', 'main', '--action', 'opened', ...args),
      ].map(({ status, stdout, stderr }) => ({ exit: status, json: JSON.parse(stdout), stderr }))
    }
    const baseline = previews()
    for (const { exit, json, stderr } of baseline) {
      assert.equal(exit, expected === 'SKIP' ? 3 : 0)
      assert.equal(stderr, '')
      assert.equal(json.reports[0].status, expected)
      if (expected === 'SKIP') assert.match(json.reports[0].reason, /commit message/)
    }
    // Supply the preference to this fixture's child processes only.
    env.GIT_CONFIG_COUNT = '1'
    env.GIT_CONFIG_KEY_0 = key
    env.GIT_CONFIG_VALUE_0 = value
    assert.equal(git('config', '--get', key), value)
    assert.deepEqual(previews(), baseline)
    assert.equal(git('rev-parse', 'HEAD'), head)
    assert.equal(git('config', '--get', key), value)
  })
}

test('detached HEAD needs an explicit branch', (t) => {
  const { git, run, ok } = repo(t)
  git('switch', '-q', '--detach')
  assert.equal(run('--staged').status, 1)
  assert.equal(ok('--staged', '--branch', 'main').reports[0].status, 'SKIP')
})
test('missing history and conflicting sources fail without leaking refs', (t) => {
  const { run } = repo(t)
  for (const args of [
    ['push', '--base', 'bad-private-ref'],
    ['push', '--base', '--help'],
    ['--staged', '--file', 'secret'],
    ['--staged', '--base', 'main'],
    ['push', '--branch', 'main', '--head', 'main'],
    ['push', '--branch', 'main', '--tag', 'v1'],
    ['--staged', '--branch', 'main', '--branch', 'dev'],
  ]) {
    const r = run(...args)
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.doesNotMatch(r.stderr, /bad-private-ref|secret/)
  }
})
test('staged deletion does not fall back to an unstaged workflow', (t) => {
  const { git, write, run, cwd } = repo(t)
  unlinkSync(join(cwd, workflow))
  git('add', '-A')
  write(workflow, policy)
  assert.equal(run('--staged').status, 1)
})
test('a tag named main does not change the inferred branch', (t) => {
  const { git, write, ok } = repo(t)
  git('tag', 'main')
  write('src/a.ts')
  git('add', '.')
  assert.equal(ok('--staged').reports[0].status, 'MATCH')
})
test('branch inference preserves trailing Unicode whitespace permitted in Git refs', (t) => {
  const { git, write, ok, base, commit } = repo(t)
  const branch = 'main\u00a0'
  git('switch', '-qc', branch)
  write('src/file.ts')
  git('add', '.')
  const explicit = ok('--staged', '--branch', branch)
  assert.equal(explicit.reports[0].status, 'SKIP')
  assert.deepEqual(ok('--staged'), explicit)
  commit()
  assert.equal(ok('push', '--base', base).reports[0].status, 'SKIP')
})
test('explicit expectations fail for skips, missing names and incomplete inputs', (t) => {
  const { run } = repo(t)
  const check = (...args) => run('push', '--branch', 'main', '--expect', 'check.yml', ...args)
  const skipped = check('--file', 'docs/readme.md')
  assert.equal(skipped.status, 3)
  assert.equal(JSON.parse(skipped.stdout).reports[0].status, 'SKIP')
  assert.equal(check('--file', 'src/base.ts').status, 0)
  assert.equal(check().status, 2)
  assert.equal(run('--staged', '--expect', 'other.yml').status, 1)
})
test('unknown job conditions affect only job previews', (t) => {
  const { write, run } = repo(t)
  write(workflow, 'on: push\njobs: {deploy: {if: secrets.PRIVATE}}')
  assert.equal(run('push', '--branch', 'main').status, 0)
  const r = run('push', '--branch', 'main', '--jobs')
  assert.equal(r.status, 2)
  assert.doesNotMatch(r.stdout, /PRIVATE/)
})
test('a large tracked workflow cannot be mistaken for an evaluated trigger', (t) => {
  const { write, git, run } = repo(t)
  write(workflow, 'on: push\n#' + 'x'.repeat(1024 * 1024))
  git('add', '.')
  assert.equal(run('--staged').status, 2)
})
test('skip marker trailers require a blank separator', (t) => {
  const { write, commit, ok, base } = repo(t)
  write('src/test.ts')
  commit('plain text\nskip-checks: true')
  assert.equal(ok('push', '--base', base).reports[0].status, 'MATCH')
})
test('an incomplete repository with an unresolved merge stops before evaluating the index', (t) => {
  const { write, git, commit, run } = repo(t)
  git('switch', '-qc', 'feature')
  write('src/base.ts', 'one')
  commit()
  git('switch', '-q', 'main')
  write('src/base.ts', 'two')
  commit()
  assert.throws(() => git('merge', 'feature'))
  const r = run('--staged')
  assert.equal(r.status, 1)
  assert.match(r.stderr, /conflicts/i)
  assert.equal(r.stdout, '')
})

test('ambiguous base names need a full ref instead of silently choosing a tag',t=>{
 const {git,commit,write,ok,run}=repo(t)
 git('branch','baseline')
 write('src/a.ts')
 commit()
 git('tag','baseline')
 assert.equal(run('push','--base','baseline').status,1)
 assert.equal(ok('push','--base','refs/heads/baseline').reports[0].status,'MATCH')
})
test('an unsupported path glob cannot block a tag preview',t=>{
 const {write,ok}=repo(t)
 write(workflow,'on: {push: {tags: ["v*"], paths: ["test[0-9].js"]}}')
 assert.equal(ok('push','--tag','v2').reports[0].status,'MATCH')
})
test('full ref paths are not branch names',t=>{
 const {run}=repo(t)
 assert.equal(run('push','--branch','refs/heads/main').status,1)
})
test('workflow files may be symbolic links in Git but are never followed',t=>{
 const {git,run}=repo(t)
 const target=git('rev-parse','HEAD:src/base.ts')
 git('update-index','--add','--cacheinfo','120000,'+target+','+workflow)
 const r=run('--staged')
 assert.equal(r.status,2)
 assert.equal(JSON.parse(r.stdout).reports[0].status,'UNKNOWN')
})

test('log output encoding cannot hide a skip marker or break a UTF-8 preview', (t) => {
  const { git, write, ok, commit, base } = repo(t)
  git('config', 'i18n.logOutputEncoding', 'ISO-8859-1')
  write('src/change.ts')
  commit('café [skip ci]')
  const report = ok('push', '--base', base)
  assert.equal(report.reports[0].status, 'SKIP')
  assert.equal(report.input.commits, 1)
  assert.doesNotMatch(JSON.stringify(report), /caf/)
  assert.equal(git('config', 'i18n.logOutputEncoding'), 'ISO-8859-1')
})

test('Windows-style CRLF workflows and messages retain lines and trailer meaning', (t) => {
  const { git, write, ok, commit, base } = repo(t)
  git('config', 'core.autocrlf', 'false')
  write(workflow, policy.replaceAll('\n', '\r\n'))
  write('src/change.ts')
  git('add', '.')
  const staged = ok('--staged').reports[0]
  assert.equal(staged.status, 'MATCH')
  assert.equal(staged.line, 5)
  commit('preview\r\n\r\n\r\nskip-checks: true')
  assert.equal(ok('push', '--base', base).reports[0].status, 'SKIP')
})

test('intent-to-add paths do not count as staged changes', (t) => {
  const { git, write, ok } = repo(t)
  write('src/intent.ts')
  git('add', '--intent-to-add', 'src/intent.ts')
  const preview = ok('--staged')
  assert.equal(preview.input.files, 0)
  assert.equal(preview.reports[0].status, 'SKIP')
  git('add', 'src/intent.ts')
  assert.equal(ok('--staged').reports[0].status, 'MATCH')
})

test('intent-to-add workflows are absent while a staged empty workflow is unknown', (t) => {
  const { git, write, run, ok } = repo(t)
  const name = '.github/workflows/empty.yml'
  write(name, '')
  git('add', '-N', name)
  assert.equal(ok('--staged').reports.length, 1)
  git('add', name)
  const real = run('--staged')
  assert.equal(real.status, 2)
  assert.equal(JSON.parse(real.stdout).reports.length, 2)
})

test('restoring only intent after a staged deletion keeps the workflow deleted', (t) => {
  const { git, run } = repo(t)
  git('rm', '--cached', workflow)
  git('add', '-N', workflow)
  assert.equal(run('--staged').status, 1)
})

test('a staged workflow addition and source survive unrelated intent placeholders', (t) => {
  const { git, write, ok } = repo(t)
  write('.github/workflows/new.yml', 'on: {push: {paths: ["docs/**"]}}')
  write('src/staged.ts')
  write('docs/placeholder.md')
  write('.github/workflows/later.yml', 'on: push')
  git('add', 'src/staged.ts', '.github/workflows/new.yml')
  git('add', '-N', 'docs/placeholder.md', '.github/workflows/later.yml')
  const preview = ok('--staged')
  assert.equal(preview.input.files, 2)
  assert.deepEqual(
    preview.reports.map(({ workflow, status }) => [workflow, status]),
    [['check.yml', 'MATCH'], ['new.yml', 'SKIP']],
  )
})

test('a shallow boundary cannot hide a pushed skip marker or shorten the commit count', (t) => {
  const { write, commit, base, run, ok } = repo(t)
  write('src/private.ts')
  const middle = commit('private [skip ci]')
  write('src/next.ts')
  const head = commit()
  assert.equal(ok('push', '--base', base).reports[0].status, 'SKIP')
  // The objects exist locally but Git stops walking at the shallow boundary.
  write('.git/shallow', head + '\n')
  const r = run('push', '--base', base)
  assert.equal(r.status, 1)
  assert.equal(r.stdout, '')
  assert.match(r.stderr, /shallow/i)
  assert.doesNotMatch(r.stderr, /private/)
  write('.git/shallow', middle + '\n')
  const complete = ok('push', '--base', middle)
  assert.equal(complete.input.commits, 1)
  assert.equal(complete.reports[0].status, 'MATCH')
  assert.equal(ok('--staged').input.files, 0)
})

test('a shallow base cannot falsely include shared commits in the push', (t) => {
  const { write, commit, git, run, ok } = repo(t)
  write('src/shared.ts')
  const common = commit('shared [skip ci]')
  write('docs/only-on-base.md')
  const base = commit()
  git('switch', '-qc', 'topic', common)
  write('src/change.ts')
  commit()
  const args = ['push', '--branch', 'main', '--base', base]
  assert.equal(ok(...args).reports[0].status, 'MATCH')
  write('.git/shallow', base + '\n')
  const r = run(...args)
  assert.equal(r.status, 1)
  assert.match(r.stderr, /shallow/i)
})

test('Git blob boundaries survive Unicode, CRLF, empty files and invalid UTF-8', (t) => {
  const { write, commit, base, run, git, ok } = repo(t)
  git('config', 'core.autocrlf', 'false')
  write('.github/workflows/a.yml', Buffer.from([0xff, 0, 0x0a]))
  write('.github/workflows/b.yml', '')
  write('.github/workflows/東京 1.yml', '# résumé\r\non: push')
  write('.github/workflows/東京 2.yml', '# résumé\r\non: push')
  write('src/私.ts')
  git('add', '.')
  const staged = run('--staged')
  commit()
  const range = run('push', '--base', base)
  for (const r of [staged, range]) {
    assert.equal(r.status, 2, r.stderr)
    const reports = JSON.parse(r.stdout).reports
    assert.deepEqual(
      reports.map(({ workflow, status, line }) => [workflow, status, line]),
      [
        ['a.yml', 'UNKNOWN', null],
        ['b.yml', 'UNKNOWN', null],
        ['check.yml', 'MATCH', 5],
        ['東京 1.yml', 'MATCH', 2],
        ['東京 2.yml', 'MATCH', 2],
      ],
    )
  }
  assert.equal(ok('push', '--base', base, '--expect', '東京 1.yml').reports.length, 1)
})

test('Git --expect reads only the selected workflow and preserves the aggregate limit', (t) => {
  const { git, write, run, ok, commit, base } = repo(t)
  const large = 'on: push\n#' + 'x'.repeat(1024 * 1024 - 10)
  for (let i = 0; i < 16; i++) write('.github/workflows/' + i + '.yml', large)
  write('src/test.ts')
  git('add', '.')
  const all = run('--staged')
  assert.equal(all.status, 1)
  assert.match(all.stderr, /16 MiB/)
  assert.equal(ok('--staged', '--expect', 'check.yml').reports.length, 1)
  commit()
  assert.equal(ok('push', '--base', base, '--expect', 'check.yml').reports.length, 1)
})

test('explicit revisions preserve Unicode spaces accepted by Git', (t) => {
  const { git, write, commit, ok, run, base } = repo(t)
  const start = 'start\u00a0'
  const end = 'test\u2003release'
  git('branch', start)
  write('src/new.ts')
  const head = commit()
  git('tag', end)
  const compare = (a, b) => ok('push', '--branch', 'main', '--base', a, '--head', b)
  assert.deepEqual(compare('refs/heads/' + start, 'refs/tags/' + end), compare(base, head))
  assert.equal(run('push', '--base', 'HEAD other').status, 1)
})

test('Git previews reject nested workflow roots even with a leading newline', (t) => {
  const { cwd, env, write, commit, base } = repo(t)
  const child = process.platform === 'win32' ? 'project' : '\nproject'
  write(child + '/.github/workflows/nested.yml', 'on: push')
  commit()
  for (const args of [['--staged'], ['push', '--base', base]]) {
    const r = spawnSync(process.execPath, [cli, ...args, '--json'], {
      cwd: join(cwd, child),
      env,
      encoding: 'utf8',
    })
    assert.equal(r.status, 1)
    assert.equal(r.stdout, '')
    assert.match(r.stderr, /repository root/)
  }
})

test('prose before skip-checks does not form a Git trailer block', (t) => {
  const { git, write, commit, ok, base } = repo(t)
  write('src/file.ts')
  commit('subject\n\n\nThis paragraph is ordinary prose.\nskip-checks: true')
  assert.equal(git('log', '-1', '--format=%(trailers)'), '')
  assert.equal(ok('push', '--base', base).reports[0].status, 'MATCH')
  const pr = ok('pull_request', '--branch', 'main', '--action', 'opened', '--base', base)
  assert.equal(pr.reports[0].status, 'MATCH')
})

test('a final skip trailer survives other trailers and empty commit messages', (t) => {
  const { git, write, commit, ok, base } = repo(t)
  git('config', 'trailer.separators', '=')
  write('src/file.ts')
  commit('subject\n\n\nReviewed-by: Test\n more detail\nskip-checks:true')
  git('commit', '-q', '--allow-empty', '--allow-empty-message', '-m', '')
  const push = ok('push', '--base', base)
  assert.equal(push.input.commits, 2)
  assert.equal(push.reports[0].status, 'SKIP')
  assert.equal(ok('push', '--base', 'HEAD').input.commits, 0)
  const pr = ok('pull_request', '--branch', 'main', '--action', 'opened', '--base', base)
  assert.equal(pr.reports[0].status, 'MATCH')
})
