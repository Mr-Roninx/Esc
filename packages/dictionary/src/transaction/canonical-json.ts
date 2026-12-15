import * as crypto from 'crypto'

/**
 * RFC 8785 JSON Canonicalization Scheme (JCS) implementation.
 * Ensures deterministic serialization across platforms and architectures.
 */
export function canonicalJson(obj: unknown): string {
  if (obj === null || obj === undefined) {
    return 'null'
  }
  if (typeof obj === 'number') {
    if (!Number.isFinite(obj)) {
      throw new TypeError('Non-finite numbers cannot be canonicalized in JSON')
    }
    return Object.is(obj, -0) ? '0' : obj.toString()
  }
  if (typeof obj === 'boolean' || typeof obj === 'string') {
    return JSON.stringify(obj)
  }
  if (Array.isArray(obj)) {
    const elements = obj.map((item) => (item === undefined ? 'null' : canonicalJson(item)))
    return `[${elements.join(',')}]`
  }
  if (typeof obj === 'object') {
    const keys = Object.keys(obj as Record<string, unknown>).sort()
    const entries: string[] = []
    for (const key of keys) {
      const val = (obj as Record<string, unknown>)[key]
      if (val !== undefined && typeof val !== 'function' && typeof val !== 'symbol') {
        entries.push(`${JSON.stringify(key)}:${canonicalJson(val)}`)
      }
    }
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(obj)
}

export function canonicalDigest(obj: unknown, algorithm: string = 'sha256'): string {
  const serialized = canonicalJson(obj)
  return `${algorithm}:${crypto.createHash(algorithm).update(serialized, 'utf-8').digest('hex')}`
}
