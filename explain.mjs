import { LineCounter, parseDocument } from 'yaml'
import { compile } from './patterns.mjs'
import { jobPreview } from './jobs.mjs'

const mapping = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const list = (value) => (Array.isArray(value) ? value : [value])
const result = (status, reason, line, pendingRisk = false) => ({
  status,
  reason,
  line,
  pendingRisk,
})
const unknown = (reason, line) => result('UNKNOWN', reason, line)
const skip = (reason, line) => result('SKIP', reason, line, true)

function trigger(triggers, ctx, locate) {
  const { event, branch, action, files, tag } = ctx
  const on = (...keys) => locate('on', ...keys)
  if (
    !['push', 'pull_request'].includes(event) ||
    !(branch || tag) ||
    (branch && tag) ||
    (tag && event !== 'push')
  )
    return unknown('invalid event or ref', on())
  const map = mapping(triggers)
  const events = map ? Object.keys(triggers) : list(triggers)
  if (!events.length || !events.every((key) => typeof key === 'string' && key.length))
    return unknown('expected an on event', on())
  if (!events.includes(event)) return result('SKIP', event + ' is absent from on', on())
  const options = map ? (triggers[event] ?? {}) : {}
  const at = (...keys) => (map ? on(event, ...keys) : on())
  const groups = ['branches', 'paths']
  if (event === 'push') groups.push('tags')
  const allowed = groups.flatMap((k) => [k, k + '-ignore'])
  if (event === 'pull_request') allowed.push('types')
  if (!mapping(options) || Object.keys(options).some((k) => !allowed.includes(k)))
    return unknown('unsupported event options', at())
  const checks = new Map()
  for (const kind of groups) {
    const ignore = kind + '-ignore'
    if (Object.hasOwn(options, kind) && Object.hasOwn(options, ignore))
      return unknown('conflicting ' + kind + ' filters', at(ignore))
    const key = Object.hasOwn(options, kind) ? kind : ignore
    if (Object.hasOwn(options, key)) checks.set(kind, key)
  }
  if (event === 'pull_request') {
    const types = Object.hasOwn(options, 'types')
      ? options.types
      : ['opened', 'synchronize', 'reopened']
    if (
      !action ||
      !Array.isArray(types) ||
      !types.length ||
      !types.every((x) => typeof x === 'string' && x)
    )
      return unknown('invalid activity or types', at('types'))
    if (!types.includes(action))
      return result(
        'SKIP',
        'pull_request activity excluded by ' + (options.types ? 'types' : 'default types'),
        options.types ? at('types') : at(),
      )
  }
  if (ctx.skipCI) return skip('commit message requests a CI skip', null)
  const refGroup = tag ? 'tags' : 'branches'
  if (!checks.has(refGroup) && checks.has(tag ? 'branches' : 'tags'))
    return skip(
      tag ? 'only branch pushes are enabled' : 'only tag pushes are enabled',
      at(checks.get(tag ? 'branches' : 'tags')),
    )
  let matchLine = at()
  for (const kind of tag ? ['tags'] : ['branches', 'paths']) {
    if (!checks.has(kind)) continue
    const key = checks.get(kind)
    const paths = kind === 'paths'
    if (paths && event === 'push' && ctx.commitCount > 1000)
      return result('MATCH', 'over 1,000 pushed commits bypass path filters', at(key))
    // Patterns on another ref or behind a decisive exclusion cannot affect this event.
    let test
    try {
      test = compile(options[key], key !== kind)
    } catch {
      return unknown('unsupported or invalid ' + key + ' patterns', at(key))
    }
    if (paths && !files) return unknown('supply changed paths for ' + key + ' with --file', at(key))
    if (paths && files.length > 3000)
      return unknown('diff exceeds the 3,000-file filter window', at(key))
    const values = paths ? files : [tag || branch]
    let accepted = false,
      excluded = -1
    for (const value of values) {
      const { accept, index } = test(value)
      if (accept) {
        accepted = true
        matchLine = index === -1 ? at(key) : at(key, index)
        break
      }
      if (index !== -1) excluded = index
    }
    if (!accepted) {
      const reason =
        paths && files.length === 0
          ? 'no changed files for ' + key
          : key + ' excluded ' + (paths ? 'all changed files' : tag ? 'the tag' : 'the branch')
      return skip(reason, excluded === -1 ? at(key) : at(key, excluded))
    }
  }
  return result('MATCH', 'event and supported filters match', matchLine)
}

export function explain(source, ctx) {
  const lines = new LineCounter()
  try {
    // Reject collection keys before toJS can stringify them in a process warning.
    const doc = parseDocument(source, {
      lineCounter: lines,
      prettyErrors: false,
      schema: 'core',
      stringKeys: true,
    })
    const issue = doc.errors[0] ?? doc.warnings[0]
    if (issue) return unknown('invalid or unsupported YAML', lines.linePos(issue.pos[0]).line)
    function locate(...keys) {
      const parent = doc.getIn(keys.slice(0, -1), true)
      const last = keys.at(-1)
      const node =
        typeof last === 'number'
          ? parent?.items?.[last]
          : parent?.items?.find((p) => p?.key?.value === last)?.key
      return node?.range ? lines.linePos(node.range[0]).line : null
    }
    const read = (key) => doc.get(key, true)?.toJS(doc, { maxAliasCount: 0 })
    const report = trigger(read('on'), ctx, locate)
    if (ctx.jobs && report.status === 'MATCH') {
      try {
        report.jobs = jobPreview(read('jobs'), ctx, locate)
      } catch {
        report.jobs = [
          {
            id: null,
            status: 'UNKNOWN',
            line: locate('jobs'),
            reason: 'unsupported job definition',
          },
        ]
      }
    }
    return report
  } catch {
    return unknown('unsupported workflow or YAML alias', null)
  }
}
