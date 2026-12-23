import type { CSSProperties } from 'react'

/** A wall of tiles. Decorative: the page always says the same thing in words. */
export function Tiles({ lit, total = 100 }: { lit: number; total?: number }) {
  return (
    <div className="wall" aria-hidden="true">
      {Array.from({ length: total }, (_, index) => (
        <i key={index} data-lit={index < lit || undefined} style={{ '--i': index } as CSSProperties} />
      ))}
    </div>
  )
}
