import { spawnSync } from 'node:child_process'
import { lstatSync, readFileSync, readdirSync } from 'node:fs'

const directory = '.github/workflows'
const maxBytes = 1024 * 1024
const decode = (bytes) => new TextDecoder('utf8', { fatal: true, ignoreBOM: true }).decode(bytes)
const records = (buffer) => decode(buffer).split('\0').filter(Boolean)
const yaml = (name) => /\.ya?ml$/.test(name)
export class InputError extends Error {}
function fail(message) {
  throw new InputError(message)
}

function git(
  args,
  error = 'Cannot read the local Git snapshot. Check the repository and available history.',
  input,
  limit = 16 * maxBytes,
) {
  const proc = spawnSync(
    'git',
    [
      '--no-pager',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.warnAmbiguousRefs=true',
      '-c',
      'log.showSignature=false',
      ...args,
    ],
    {
      env: {
        ...process.env,
        GIT_NO_LAZY_FETCH: '1',
        GIT_TERMINAL_PROMPT: '0',
        GIT_OPTIONAL_LOCKS: '0',
        GIT_NO_REPLACE_OBJECTS: '1',
        GIT_ALLOW_PROTOCOL: '',
      },
      timeout: 15000,
      input,
      maxBuffer: limit,
      windowsHide: true,
      stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    },
  )
  if (proc.error?.code === 'ENOENT') fail('Git was not found on PATH.')
  if (proc.error?.code === 'ENOBUFS')
    fail('Git output exceeded the local scan limit. Try a smaller comparison.')
  if (proc.error || proc.status !== 0) fail(error)
  if (args[0] === 'rev-parse' && args.includes('--verify') && proc.stderr.length)
    fail('Cannot resolve a unique commit. Use a full ref or commit ID.')
  return proc.stdout
}

function resolve(ref) {
  // Git rejects ASCII whitespace, but Unicode spaces can be part of a ref.
  if (!ref || ref.startsWith('-') || /[\x00-\x20\x7f:\\]/.test(ref) || ref.includes('..'))
    fail('Expected a single local Git revision.')
  const id = decode(
    git(
      ['rev-parse', '--verify', '--end-of-options', ref + '^{commit}'],
      'Cannot resolve a commit. Check the ref and local history.',
    ),
  ).trim()
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) fail('Expected one commit.')
  return id
}

function entries(head) {
  const args = head
    ? ['ls-tree', '-rz', head, '--', directory + '/']
    : ['ls-files', '--stage', '-z', '--', directory + '/']
  return records(git(args)).flatMap((row) => {
    const tab = row.indexOf('\t')
    const [mode, second, third] = row.slice(0, tab).split(' ')
    const name = row.slice(tab + 1).slice(directory.length + 1)
    if (!yaml(name) || name.includes('/')) return []
    return [{ name, mode, oid: head ? third : second }]
  })
}

function select(items, expected) {
  if (expected) {
    const item = items.find(({ name }) => name === expected)
    if (!item)
      fail('Expected workflow not found. Use its exact filename, including .yml or .yaml.')
    return [item]
  }
  if (!items.length)
    fail(
      'No YAML workflows in .github/workflows for this snapshot. Check the repository root and selected revision.',
    )
  if (items.length > 256) fail('This preview supports at most 256 workflows.')
  return items
}

function load(items, read) {
  let bytesRead = 0
  return items.map((item) => {
    const raw = read(item)
    if (!raw || raw.length > maxBytes) return { workflow: item.name, source: null }
    bytesRead += raw.length
    if (bytesRead > 16 * maxBytes) fail('Workflow contents exceed 16 MiB.')
    try {
      return { workflow: item.name, source: decode(raw) }
    } catch {
      return { workflow: item.name, source: null }
    }
  })
}

function disk(expected) {
  for (const path of ['.github', directory]) {
    const info = lstatSync(path, { throwIfNoEntry: false })
    if (!info) fail('No YAML workflows in .github/workflows. Run at the project root.')
    if (!info.isDirectory()) fail('Expected regular workflow directories.')
  }
  // Lossy decoding can turn two distinct filenames into the same path.
  const exact = expected && Buffer.from(expected)
  const items = readdirSync(directory, { encoding: 'buffer' })
    .filter((raw) => (!exact || raw.equals(exact)) && yaml(raw))
    .map((raw) => {
      try {
        return decode(raw)
      } catch {
        fail('Workflow filenames must be valid UTF-8. Use --expect to select a known file.')
      }
    })
    .sort()
    .map((name) => ({ name }))
  return load(select(items, expected), ({ name }) => {
    const path = directory + '/' + name
    const info = lstatSync(path)
    return info.isFile() && info.size <= maxBytes ? readFileSync(path) : null
  })
}

// Check sizes before asking for content. Only object IDs go to Git's stdin.
function readBlobs(items) {
  if (!items.length) return
  const request = (list) => list.map(({ oid }) => oid + '\n').join('')
  const error = 'Cannot read workflow blobs. Check the local Git objects.'
  const headers = decode(git(['cat-file', '--batch-check'], error, request(items))).split('\n')
  const readable = []
  let total = 0
  for (const [i, item] of items.entries()) {
    const [id, type, size] = headers[i]?.split(' ') ?? []
    if (id !== item.oid || type !== 'blob' || !/^\d+$/.test(size)) fail(error)
    if (Number(size) > maxBytes) continue
    total += Number(size)
    if (total > 16 * maxBytes) fail('Workflow contents exceed 16 MiB.')
    item.size = Number(size)
    readable.push(item)
  }
  if (!readable.length) return

  // Allow room for each header and delimiter. Use byte lengths because
  // the content itself can contain newlines, NULs or invalid UTF-8.
  const limit = 16 * maxBytes + 128 * readable.length
  const data = git(['cat-file', '--batch'], error, request(readable), limit)
  let offset = 0
  for (const item of readable) {
    const header = Buffer.from(item.oid + ' blob ' + item.size + '\n')
    if (!data.subarray(offset, offset + header.length).equals(header)) fail(error)
    offset += header.length
    item.raw = data.subarray(offset, offset + item.size)
    offset += item.size
    if (data[offset++] !== 10) fail(error)
  }
  if (offset !== data.length) fail(error)
}

function blobs(candidates, expected) {
  const items = select(candidates, expected)
  readBlobs(items.filter(({ mode }) => /^100(644|755)$/.test(mode)))
  return load(items, (item) => item.raw)
}

function staged(branch, expected) {
  const index = () => git(['ls-files', '--stage', '-z'])
  const before = index()
  if (git(['ls-files', '--unmerged', '-z']).length)
    fail('Resolve index conflicts before previewing staged files.')
  const head = resolve('HEAD')
  // ls-files includes intent-to-add placeholders, even when the next commit
  // would omit them. Apply Git's visible index changes to the HEAD filenames.
  const diff = () =>
    git([
      'diff-index',
      '--cached',
      '--ita-invisible-in-index',
      '--no-renames',
      '--ignore-submodules=none',
      '--no-ext-diff',
      '--no-textconv',
      '--name-status',
      '-z',
      head,
      '--',
    ])
  const initialDiff = diff()
  const fields = records(initialDiff)
  const visible = new Set(entries(head).map(({ name }) => directory + '/' + name))
  const files = []
  for (let i = 0; i < fields.length; i += 2) {
    const status = fields[i]
    const path = fields[i + 1]
    if (!path || !['A', 'D', 'M', 'T'].includes(status))
      fail('Unexpected staged change. Check the Git index.')
    files.push(path)
    if (status === 'D') visible.delete(path)
    else visible.add(path)
  }
  const workflows = blobs(
    entries().filter(({ name }) => visible.has(directory + '/' + name)),
    expected,
  )
  // Staging an empty file can change its intent flag without changing its blob ID.
  if (!before.equals(index()) || !initialDiff.equals(diff()) || head !== resolve('HEAD'))
    fail('The Git index or HEAD changed during preview. Retry.')
  return { mode: 'staged', branch, files, workflows }
}

function skipInstruction(message, trailers) {
  return (
    /\[(?:skip ci|ci skip|no ci|skip actions|actions skip)\]/i.test(message) ||
    (trailers.trimEnd() !== '' &&
      /\n\n\n(?:[^\n]+\n)*skip-checks: ?true$/i.test(message.replaceAll('\r\n', '\n').trimEnd()))
  )
}

function range(options, event, branch, shallow) {
  const base = resolve(options.base)
  const head = resolve(options.head ?? 'HEAD')
  const pr = event === 'pull_request'
  // Git treats shallow boundaries as roots. A boundary exclusive to either
  // side can hide new commits or make shared commits look new. A common
  // boundary (e.g. a shallow checkout containing HEAD and HEAD~1) is safe.
  if (shallow && git(['rev-list', '--max-parents=0', '-1', base + '...' + head, '--']).length)
    fail('Incomplete shallow history. Deepen the checkout or supply changed paths with --file.')
  let start = base
  if (pr) {
    const ancestors = decode(
      git(['merge-base', '--all', base, head], 'No merge base available. Check the local history.'),
    )
      .trim()
      .split('\n')
    if (ancestors.length !== 1) fail('Multiple merge bases. Provide paths explicitly.')
    start = ancestors[0]
  }
  const diff = git([
    'diff-tree',
    '--no-commit-id',
    '-r',
    '--no-renames',
    '--ignore-submodules=none',
    '--no-ext-diff',
    '--no-textconv',
    '--name-only',
    '-z',
    start,
    head,
    '--',
  ])
  // Git identifies real trailers. The raw body still determines the required
  // blank lines, final position and spelling. Empty fields are significant.
  const fields = decode(
    git([
      // Pin the comment prefix for this log only. Newer Git aliases core.commentString to it.
      '-c',
      'core.commentChar=#',
      '-c',
      'trailer.separators=:',
      'log',
      '--no-notes',
      '--encoding=UTF-8',
      '--format=%B%x00%(trailers:key=skip-checks,valueonly)',
      '-z',
      ...(pr ? ['-1', head] : [base + '..' + head]),
      '--',
    ]),
  ).split('\0')
  if (fields.pop() !== '' || fields.length % 2) fail('Unexpected Git log output.')
  let skipCI = false
  for (let i = 0; i < fields.length; i += 2)
    skipCI ||= skipInstruction(fields[i], fields[i + 1])
  return {
    mode: pr ? 'merge-base' : 'two-dot',
    branch,
    files: records(diff),
    skipCI,
    commitCount: pr ? undefined : fields.length / 2,
    workflows: blobs(entries(head), options.expect),
  }
}

export function snapshot(options, event) {
  if (!options.staged && !options.base)
    return {
      mode: 'manual',
      branch: options.branch,
      files: options.file,
      workflows: disk(options.expect),
    }
  const [inside, shallow, ...prefix] = decode(
    git(['rev-parse', '--is-inside-work-tree', '--is-shallow-repository', '--show-prefix']),
  ).split('\n')
  if (inside !== 'true' || prefix.some(Boolean))
    fail('Run Git previews at the repository root.')
  let branch = options.branch
  if (!branch && !options.tag)
    branch = decode(
      git(['symbolic-ref', '-q', 'HEAD'], 'Detached HEAD. Supply --branch explicitly.'),
    )
      .replace(/\r?\n$/, '')
      .replace(/^refs\/heads\//, '')
  return options.staged
    ? staged(branch, options.expect)
    : range(options, event, branch, shallow === 'true')
}
