function requireInput(ok) {
  if (!ok) throw new Error('Unsupported input')
}

// Only * inside a segment and ** as a whole segment. No user-supplied regex.
function segment(pattern, value) {
  let i = 0,
    j = 0,
    star = -1,
    back = 0
  while (j < value.length) {
    if (pattern[i] === '*') {
      star = i++
      back = j
    } else if (pattern[i] === value[j]) {
      i++
      j++
    } else if (star !== -1) {
      i = star + 1
      j = ++back
    } else return false
  }
  return i === pattern.length || pattern.slice(i) === '*'
}

function match(parts, value) {
  const path = value.split('/')
  const row = [true, ...path.map(() => false)]
  for (const part of parts) {
    if (part === '**') {
      for (let j = 1; j <= path.length; j++) row[j] ||= row[j - 1]
    } else {
      for (let j = path.length; j > 0; j--) row[j] = row[j - 1] && segment(part, path[j - 1])
      row[0] = false
    }
  }
  // The slash in a trailing "/**" must exist in the input.
  if (parts.at(-1) === '**' && parts.length > 1) {
    return row.slice(0, -1).some(Boolean)
  }
  return row.at(-1)
}

export function compile(patterns, ignore) {
  requireInput(Array.isArray(patterns) && patterns.length && patterns.length <= 100)
  const rules = patterns.map((pattern) => {
    requireInput(typeof pattern === 'string' && pattern.length <= 256)
    const negative = pattern.startsWith('!')
    const plain = negative ? pattern.slice(1) : pattern
    requireInput(!(negative && ignore) && /^[\p{L}\p{M}\p{N}_. @/*-]+$/u.test(plain))
    const parts = plain.split('/')
    requireInput(parts.every((part) => part && (part === '**' || !part.includes('**'))))
    return { parts, negative }
  })
  requireInput(rules.some((rule) => !rule.negative))
  return (value) => {
    let included = false
    let index = -1
    for (const [i, rule] of rules.entries()) {
      if (match(rule.parts, value)) {
        included = !rule.negative
        index = i
      }
    }
    return { accept: ignore ? !included : included, index }
  }
}
