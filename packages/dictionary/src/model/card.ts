export type Provenance = 'parsed' | 'inferred' | 'declared'

export type ExportKind =
  | 'function'
  | 'class'
  | 'type'
  | 'constant'
  | 'interface'
  | 'method'
  | 'variable'

export interface FieldWithProvenance<T = string> {
  text: T
  value?: T
  source: Provenance
}

export interface SymbolExportCard {
  name: string
  kind: ExportKind
  signature: string
  source: Provenance
}

export interface FileCard {
  id: string
  hash: string
  language: string
  purpose: FieldWithProvenance<string>
  exports: SymbolExportCard[]
  imports: string[]
  importedBy: string[]
  reads: string[]
  writes: string[]
  usecases: string[]
  invariants: string[]
  changeRisk: string
  lastAnalyzed: string
}

export interface CardProvenance {
  purpose: Provenance
  invariants: Provenance
  changeRisk: Provenance
}

export function createFileCard(
  id: string,
  hash: string,
  language: string,
): FileCard {
  return {
    id,
    hash,
    language,
    purpose: { text: '', value: '', source: 'parsed' },
    exports: [],
    imports: [],
    importedBy: [],
    reads: [],
    writes: [],
    usecases: [],
    invariants: [],
    changeRisk: '',
    lastAnalyzed: new Date().toISOString(),
  }
}

export function isFresh(card: FileCard, currentHash: string): boolean {
  return card.hash === currentHash
}

export const MAX_PURPOSE_CHARS = 160
export const MAX_INVARIANT_CHARS = 120
export const MAX_INVARIANTS = 5
export const MAX_CHANGE_RISK_CHARS = 200

export function validateCard(card: FileCard): string[] {
  const errors: string[] = []
  const purposeText = card.purpose.text || card.purpose.value || ''
  if (purposeText.length > MAX_PURPOSE_CHARS) {
    errors.push(`Purpose exceeds ${MAX_PURPOSE_CHARS} characters`)
  }
  if (card.invariants.length > MAX_INVARIANTS) {
    errors.push(`More than ${MAX_INVARIANTS} invariants`)
  }
  for (const inv of card.invariants) {
    if (inv.length > MAX_INVARIANT_CHARS) {
      errors.push(`Invariant exceeds ${MAX_INVARIANT_CHARS} characters`)
    }
  }
  if (card.changeRisk.length > MAX_CHANGE_RISK_CHARS) {
    errors.push(`Change risk exceeds ${MAX_CHANGE_RISK_CHARS} characters`)
  }
  return errors
}
