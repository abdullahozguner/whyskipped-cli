// Interpret only a fixed grammar. Workflow text is never JavaScript.
function condition(value, ctx) {
  if (value === undefined || value === true) return true
  if (value === false) return false
  if (typeof value !== 'string' || value.length > 1024) return null
  let expr = value.trim()
  if (expr.startsWith('${{') && expr.endsWith('}}')) expr = expr.slice(3, -2).trim()
  if (/^always\(\)$/i.test(expr)) return 'always'
  if (/^(true|success\(\))$/i.test(expr)) return true
  if (/^false$/i.test(expr)) return false
  const push = ctx.event === 'push'
  const fields = {
    'github.event_name': ctx.event,
    'github.event.action': ctx.action,
    'github.ref': push
      ? ctx.tag
        ? 'refs/tags/' + ctx.tag
        : 'refs/heads/' + ctx.branch
      : undefined,
    'github.ref_name': push ? ctx.tag || ctx.branch : undefined,
    'github.ref_type': push ? (ctx.tag ? 'tag' : 'branch') : undefined,
    'github.base_ref': push ? undefined : ctx.branch,
    'github.head_ref': push ? undefined : ctx.headBranch,
  }
  const equal = /^(github\.[\w.]+)\s*(==|!=)\s*'((?:[^']|'')*)'$/i.exec(expr)
  const prefix = /^startsWith\(\s*(github\.[\w.]+)\s*,\s*'((?:[^']|'')*)'\s*\)$/i.exec(expr)
  const key = equal?.[1] ?? prefix?.[1]
  const actual = key && fields[key.toLowerCase()]?.toLowerCase()
  if (actual === undefined) return null
  const literal = (equal ? equal[3] : prefix[2]).replaceAll("''", "'").toLowerCase()
  if (equal) return (actual === literal) === (equal[2] === '==')
  return actual.startsWith(literal)
}

export function jobPreview(jobs, ctx, locate) {
  if (
    !jobs ||
    typeof jobs !== 'object' ||
    Array.isArray(jobs) ||
    !Object.keys(jobs).length ||
    Object.keys(jobs).length > 256
  )
    return [{ id: null, status: 'UNKNOWN', line: locate('jobs'), reason: 'expected 1–256 jobs' }]
  const active = new Set()
  const ready = new Map()
  function visit(id) {
    if (ready.has(id)) return ready.get(id)
    if (active.has(id)) return { status: 'UNKNOWN', invalid: true }
    active.add(id)
    const job = jobs[id]
    const outcome = (status, reason, key) => ({
      id,
      status,
      reason,
      line: key ? locate('jobs', id, key) : locate('jobs', id),
    })
    function decide() {
      if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id))
        return { ...outcome('UNKNOWN', 'invalid job ID'), id: null, invalid: true }
      if (!job || typeof job !== 'object' || Array.isArray(job))
        return { ...outcome('UNKNOWN', 'invalid job definition'), invalid: true }
      const needs = job.needs === undefined ? [] : [job.needs].flat()
      if (needs.some((x) => typeof x !== 'string' || !Object.hasOwn(jobs, x)))
        return { ...outcome('UNKNOWN', 'unresolved dependency', 'needs'), invalid: true }
      const dependencies = needs.map(visit)
      if (dependencies.some((d) => d.invalid))
        return { ...outcome('UNKNOWN', 'cyclic or invalid dependency', 'needs'), invalid: true }
      const value = condition(job.if, ctx)
      if (value === null)
        return outcome('UNKNOWN', 'if needs runtime data or unsupported syntax', 'if')
      if (value === false) return outcome('SKIP', 'if evaluated to false', 'if')
      if (value === 'always')
        return outcome('ELIGIBLE', 'always() permits skipped dependencies', 'if')
      const states = dependencies.map((dep) => dep.status)
      if (states.includes('SKIP')) return outcome('SKIP', 'a required job is skipped', 'needs')
      if (states.includes('UNKNOWN'))
        return outcome('UNKNOWN', 'dependency result is unknown', 'needs')
      if (states.length) return outcome('CONDITIONAL', 'requires successful dependencies', 'needs')
      return outcome(
        'ELIGIBLE',
        job.if === undefined ? 'no job condition' : 'if evaluated to true',
        job.if === undefined ? null : 'if',
      )
    }
    const result = decide()
    active.delete(id)
    ready.set(id, result)
    return result
  }
  return Object.keys(jobs)
    .map(visit)
    .map(({ invalid, ...report }) => report)
}
