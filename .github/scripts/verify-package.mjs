// Exercise the same commands from the checkout and a fresh POSIX installation.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const source = join(root, 'cli.mjs')
const readme = readFileSync(join(root, 'README.md'), 'utf8')
const demo = readme.split('\x60\x60\x60text\n')[1].split('\x60\x60\x60')[0]
const temp = mkdtempSync(join(tmpdir(), 'whyskipped 日本 '))
const project = join(temp, 'example project')
const install = join(temp, 'clean install')
const bin = join(install, 'node_modules/.bin/whyskipped')

function run(cwd, command, args, status = 0) {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', timeout: 120_000 })
  if (result.error) throw result.error
  assert.equal(result.status, status, [command, ...args, result.stderr, result.stdout].join(' '))
  if (status === 1) assert.match(result.stderr, /Expected regular workflow directories/)
  else if (command === bin || command === process.execPath) assert.equal(result.stderr, '')
  return result.stdout
}

function packAndInstall() {
  const [pkg] = JSON.parse(run(root, 'npm', [
    'pack', '--json', '--ignore-scripts', '--pack-destination', temp,
  ]))
  const archive = join(temp, pkg.filename)
  const files = [
    'CHANGELOG.md', 'LICENSE', 'README.md', 'cli.mjs', 'docs/reference.md',
    'explain.mjs', 'jobs.mjs', 'package.json', 'patterns.mjs', 'repository.mjs',
  ]
  const entries = run(temp, 'tar', ['-tzf', archive]).trim().split('\n').sort()
  assert.deepEqual(entries, files.map(file => 'package/' + file))
  console.log(pkg.filename, 'SHA-256', createHash('sha256').update(readFileSync(archive)).digest('hex'))

  mkdirSync(install)
  run(install, 'npm', [
    'install', '--ignore-scripts', '--no-fund', '--no-audit', '--no-save', archive,
  ])
  const installed = join(install, 'node_modules/whyskipped')
  for (const file of files) {
    assert.ok(readFileSync(join(root, file)).equals(readFileSync(join(installed, file))), file)
  }
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  assert.equal(manifest.private, true)
  assert.equal(manifest.license, 'MIT')
  assert.ok(lstatSync(bin).isSymbolicLink())
  assert.equal(realpathSync(bin), realpathSync(join(installed, 'cli.mjs')))
  assert.equal(run(install, bin, ['--version']).trim(), manifest.version)
  assert.match(run(install, bin, ['--help']), /--expect FILE/)
  console.log('Verified package contents, executable link, version and help')
}

function preview(args, status = 0) {
  const expected = run(project, process.execPath, [source, ...args], status)
  assert.equal(run(project, bin, args, status), expected)
  return expected
}

function examples() {
  const git = (...args) => run(project, 'git', args)
  const write = (file, data) => writeFileSync(join(project, file), data)
  const workflows = join(project, '.github/workflows')
  mkdirSync(workflows, { recursive: true })
  mkdirSync(join(project, 'src'))
  assert.equal(preview(['--demo', '--jobs']), demo)
  const reports = JSON.parse(preview(['--demo', '--jobs', '--json'])).reports
  assert.deepEqual(reports.map(report => report.status), ['SKIP', 'MATCH'])
  assert.deepEqual(reports[1].jobs.map(job => job.status), ['ELIGIBLE', 'SKIP'])

  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Example')
  git('config', 'user.email', 'test@example.invalid')
  write('.github/workflows/ci.yml', [
    'on:', '  push:', '    branches: [main]', '    tags: ["v*"]', '    paths: ["src/**"]',
    '  pull_request:', '    branches: [main]', '    paths: ["src/**"]',
    'jobs:', '  build:', '    runs-on: ubuntu-latest', '    steps: [{run: echo OK}]', '',
  ].join('\r\n'))
  git('add', '.')
  git('commit', '-qm', 'Add CI')
  git('update-ref', 'refs/remotes/origin/main', 'HEAD')
  write('src/東京 demo.ts', 'first\n')
  git('add', '.')
  git('commit', '-qm', 'Change source')
  write('README.md', 'documentation\n')
  git('add', 'README.md')
  assert.match(preview(['--staged', '--expect', 'ci.yml'], 3), /SKIP/)
  write('src/東京 demo.ts', 'next\n')
  git('add', 'src')
  const prefix = 'node "/path/to/whyskipped-cli/cli.mjs" '
  const commands = readme.split('\n').filter(line => line.startsWith(prefix))
  assert.equal(commands.length, 6)
  for (const line of commands) {
    const args = line.slice(prefix.length).split(' ')
    const output = preview(args)
    if (args.includes('--json')) {
      const result = JSON.parse(output)
      assert.equal(result.input.files, 2)
      assert.equal(result.reports[0].status, 'MATCH')
    } else {
      assert.match(output, /MATCH  "ci\.yml"/)
    }
  }
  console.log('Verified the demo, six README examples, JSON and --expect exit 3')

  write('.github/workflows/検証.yml', 'on: push\n')
  git('add', '.github')
  const unicode = JSON.parse(preview(['--staged', '--expect', '検証.yml', '--json']))
  assert.equal(unicode.reports[0].workflow, '検証.yml')
  assert.equal(unicode.reports[0].status, 'MATCH')

  write('target.yml', 'on: push\n')
  symlinkSync('../../target.yml', join(workflows, 'link.yml'))
  git('add', '.github/workflows/link.yml')
  const manual = ['push', '--branch', 'main', '--file', 'src/app.ts']
  for (const mode of [manual, ['--staged']]) {
    const result = JSON.parse(preview([...mode, '--expect', 'link.yml', '--json'], 2))
    assert.equal(result.reports[0].status, 'UNKNOWN')
  }
  renameSync(workflows, join(project, '.github/real'))
  symlinkSync('real', workflows)
  assert.equal(preview(manual, 1), '')
  console.log('Verified Unicode paths and rejection of workflow file and directory symlinks')
}

try {
  packAndInstall()
  examples()
} finally {
  rmSync(temp, { recursive: true, force: true })
}
