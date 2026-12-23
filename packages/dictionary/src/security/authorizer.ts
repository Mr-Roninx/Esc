import * as path from 'path'
import * as fs from 'fs'
import { ErrorTaxonomy } from '../core/errorTaxonomy'

export type SecurityCapability =
  | 'graph.read'
  | 'graph.commit'
  | 'sync.configure'
  | 'sync.agent.attach'
  | 'sync.assessment.submit'
  | 'task.manage'
  | 'task.verify'

export interface SecurityPrincipal {
  id: string
  principalType: 'human' | 'agent' | 'service'
  scopes?: string[]
}

const PRINCIPAL_CAPABILITIES: Record<'human' | 'agent' | 'service', Set<SecurityCapability>> = {
  human: new Set([
    'graph.read',
    'graph.commit',
    'sync.configure',
    'sync.agent.attach',
    'sync.assessment.submit',
    'task.manage',
    'task.verify',
  ]),
  service: new Set([
    'graph.read',
    'graph.commit',
    'sync.configure',
    'task.verify',
  ]),
  agent: new Set([
    'graph.read',
    'sync.agent.attach',
    'sync.assessment.submit',
    'task.manage',
  ]),
}

export class SecurityAuthorizer {
  public static hasCapability(principal: SecurityPrincipal, capability: SecurityCapability): boolean {
    const allowed = PRINCIPAL_CAPABILITIES[principal.principalType]
    if (!allowed) return false
    return allowed.has(capability)
  }

  public static assertCapability(principal: SecurityPrincipal, capability: SecurityCapability): void {
    if (!this.hasCapability(principal, capability)) {
      throw ErrorTaxonomy.securityViolation(
        `Principal '${principal.id}' (${principal.principalType}) lacks required capability '${capability}'`
      )
    }
  }

  private static isWithinRoot(rootPath: string, candidatePath: string): boolean {
    const cleanRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    const cleanTarget = candidatePath.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
    if (!cleanRoot) return cleanTarget.startsWith('/')
    return cleanTarget === cleanRoot || cleanTarget.startsWith(`${cleanRoot}/`)
  }

  private static resolveDeepestExistingRealpath(targetPath: string): string {
    let probe = targetPath
    const suffix: string[] = []
    while (!fs.existsSync(probe)) {
      const parent = path.dirname(probe)
      if (parent === probe) break
      suffix.unshift(path.basename(probe))
      probe = parent
    }
    const realBase = fs.existsSync(probe) ? fs.realpathSync(probe) : probe
    return suffix.length > 0 ? path.join(realBase, ...suffix) : realBase
  }

  public static assertPathContained(projectRoot: string, targetPath: string): string {
    const resolvedRoot = path.resolve(projectRoot)
    const resolvedTarget = path.resolve(projectRoot, targetPath)
    // Linux and macOS take "\\" as part of a name, but the path may later be used on Windows
    const windowsTarget = path.resolve(
      resolvedRoot,
      path.relative(resolvedRoot, resolvedTarget).replace(/\\/g, '/')
    )

    if (!this.isWithinRoot(resolvedRoot, resolvedTarget) || !this.isWithinRoot(resolvedRoot, windowsTarget)) {
      throw ErrorTaxonomy.securityViolation(
        `Path escape detected: '${targetPath}' resolves outside project root '${projectRoot}'`
      )
    }

    // Check realpath (or deepest existing ancestor) to prevent symlink escapes
    const realRoot = fs.existsSync(resolvedRoot) ? fs.realpathSync(resolvedRoot) : resolvedRoot
    const realTarget = this.resolveDeepestExistingRealpath(resolvedTarget)
    if (!this.isWithinRoot(realRoot, realTarget)) {
      throw ErrorTaxonomy.securityViolation(
        `Symlink escape detected: '${targetPath}' points outside project root`
      )
    }

    return resolvedTarget
  }

  public static sanitizeUntrustedText(text: string): string {
    if (!text) return ''
    // Sanitize instructions aiming to hijack prompt context
    return text
      .replace(
        /(?:system\s*prompt|system\s*instruction|(?:ignore|disregard|forget)\s+(?:all\s+)?previous\s+instructions|override\s+system\s+instructions?)/gi,
        '[REDACTED_INSTRUCTION]'
      )
      .replace(/<\|(?:im_start|im_end|system|user|assistant|endoftext)\|>/gi, '[REDACTED_TOKEN]')
      .replace(/\[\/?INST\]/gi, '[REDACTED_INST]')
      .replace(/<<\/?SYS>>/gi, '[REDACTED_INST]')
  }

  public static redactSecrets(text: string): string {
    if (!text) return ''
    return text
      .replace(/sk-(?:live-|test-)?[a-zA-Z0-9_-]{20,}/g, '[REDACTED_OPENAI_KEY]')
      .replace(/AKIA[0-9A-Z]{16}/g, '[REDACTED_AWS_KEY]')
      .replace(/gh[pousr]_[a-zA-Z0-9]{20,}/g, '[REDACTED_GITHUB_TOKEN]')
      .replace(/esc_live_[a-zA-Z0-9]{16,}/g, '[REDACTED_ESC_KEY]')
      .replace(/rzp_(?:live|test)_[a-zA-Z0-9]{8,}/g, '[REDACTED_RAZORPAY_KEY]')
      .replace(
        /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/g,
        '[REDACTED_PRIVATE_KEY]'
      )
  }
}
