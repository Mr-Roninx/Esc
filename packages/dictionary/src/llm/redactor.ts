export class Redactor {
  private patterns: RegExp[]

  constructor(patterns?: RegExp[]) {
    this.patterns = patterns || this.defaultPatterns()
  }

  private defaultPatterns(): RegExp[] {
    return [
      // Known secret token prefixes (OpenAI, AWS, GitHub, Esc, Razorpay, Stripe)
      /\bsk-(?:live-|test-)?[A-Za-z0-9_-]{16,}/g,
      /\bAKIA[0-9A-Z]{16}\b/g,
      /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
      /\besc_live_[A-Za-z0-9]{16,}/g,
      /\brzp_(?:live|test)_[A-Za-z0-9]{8,}/g,
      // Key-value API keys, secrets, tokens, passwords (masks the secret value)
      /((?:api[_-]?key|apikey|secret[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd)\s*[:=]\s*['"]?)([^\s'"`#;,]{6,})(['"]?)/gi,
      // JWTs
      /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g,
      // Private keys (RSA, EC, OPENSSH, PGP, generic PKCS#8)
      /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
      // Connection strings (masks embedded credentials/URL)
      /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp|mssql):\/\/[^\s'"`<>]+/gi,
      // .env sensitive variable values (quoted or unquoted)
      /^([A-Z][A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASS|DSN|URI|CREDENTIAL)[A-Z0-9_]*\s*=\s*)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s#\r\n]+)/gm,
    ]
  }

  redact(text: string): string {
    if (!text) return ''
    let result = text
    for (const pattern of this.patterns) {
      // Reset lastIndex for stateful /g regexes passed externally
      pattern.lastIndex = 0
      result = result.replace(pattern, (...args: unknown[]) => {
        // Capture-group patterns preserve the key/prefix and mask only the value
        const match = args[0] as string
        const g1 = args[1]
        const g2 = args[2]
        const g3 = args[3]
        if (typeof g1 === 'string' && typeof g2 === 'string') {
          return `${g1}[REDACTED]${typeof g3 === 'string' ? g3 : ''}`
        }
        if (typeof g1 === 'string' && /^([A-Z][A-Z0-9_]*\s*=\s*)/.test(g1)) {
          return `${g1}[REDACTED]`
        }
        return match ? '[REDACTED]' : ''
      })
    }
    return result
  }
}

export const redactor = new Redactor()