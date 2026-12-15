/**
 * Levenshtein distance and fuzzy command suggestions
 */

export function levenshteinDistance(a: string, b: string): number {
  const an = a.length
  const bn = b.length
  if (an === 0) return bn
  if (bn === 0) return an

  const matrix: number[][] = []

  for (let i = 0; i <= bn; ++i) matrix[i] = [i]
  for (let i = 0; i <= an; ++i) matrix[0][i] = i

  for (let i = 1; i <= bn; ++i) {
    for (let j = 1; j <= an; ++j) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1]
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1, // substitution
          matrix[i][j - 1] + 1, // insertion
          matrix[i - 1][j] + 1 // deletion
        )
      }
    }
  }

  return matrix[bn][an]
}

export function findClosestCommand(
  input: string,
  candidates: string[],
  maxDistance: number = 3
): string | undefined {
  const normalized = input.toLowerCase()
  let bestCandidate: string | undefined
  let bestDistance = maxDistance + 1

  for (const candidate of candidates) {
    const dist = levenshteinDistance(normalized, candidate.toLowerCase())
    if (dist < bestDistance) {
      bestDistance = dist
      bestCandidate = candidate
    }
  }

  return bestDistance <= maxDistance ? bestCandidate : undefined
}
