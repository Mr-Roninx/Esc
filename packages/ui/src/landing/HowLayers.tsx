import { useState } from 'react'

const SIZE = 300
const DEPTH = 12
const GAP = 150

const LAYERS = [
  { name: 'Screens', detail: 'What people see and click.' },
  { name: 'APIs', detail: 'What runs behind each click.' },
  { name: 'Data', detail: 'Where it all ends up.' },
]

/** Flat drawings; the layer transform tilts them into place. The lit shape sits at the same spot on each. */
const DRAWINGS = [
  <>
    <rect x="24" y="24" width="252" height="26" rx="6" />
    <rect x="24" y="66" width="70" height="210" rx="6" />
    <rect x="110" y="66" width="166" height="60" rx="6" />
    <rect x="110" y="200" width="76" height="76" rx="6" />
    <rect x="200" y="200" width="76" height="76" rx="6" />
    <rect className="is-lit" x="110" y="142" width="166" height="42" rx="21" />
  </>,
  <>
    {[24, 78, 196, 250].map((y, index) => (
      <rect key={y} x="24" y={y} width={index % 2 ? 180 : 252} height="26" rx="13" />
    ))}
    <rect className="is-lit" x="24" y="142" width="252" height="42" rx="21" />
  </>,
  <>
    {[24, 63, 102, 200, 239].map((y) =>
      [24, 110, 196].map((x) => <rect key={`${x}-${y}`} x={x} y={y} width="80" height="32" rx="3" />)
    )}
    <rect className="is-lit" x="24" y="142" width="252" height="42" rx="3" />
  </>,
]

// Center of the lit shape once tilted
const LINK_X = 0.866 * (193 - 163)
const LINK_Y = 0.5 * (193 + 163)

export function HowLayers() {
  const [active, setActive] = useState(0)
  const half = SIZE * 0.866

  return (
    <section id="how-it-works" className="esc-ui section how-layers" aria-labelledby="how-title">
      <div>
        <h2 id="how-title">One map of your app.</h2>
        <div className="layer-list">
          {LAYERS.map((layer, index) => (
            <button key={layer.name} type="button" aria-pressed={index === active} onClick={() => setActive(index)}>
              <strong>{layer.name}</strong>
              <span>{layer.detail}</span>
            </button>
          ))}
        </div>
      </div>
      <svg viewBox={`${-half - 6} -30 ${half * 2 + 12} ${SIZE + GAP * 2 + DEPTH + 36}`} aria-hidden="true">
        {[2, 1, 0].map((index) => (
          <g key={index} className="layer" data-active={index === active || undefined}>
            <g transform={`translate(0 ${index * GAP})`}>
              <g className="layer-slab" onClick={() => setActive(index)}>
                <path
                  className="layer-edge"
                  d={`M${-half} ${SIZE / 2}L0 ${SIZE}L${half} ${SIZE / 2}v${DEPTH}L0 ${SIZE + DEPTH}L${-half} ${SIZE / 2 + DEPTH}Z`}
                />
                <g transform="matrix(.866 .5 -.866 .5 0 0)">
                  <rect className="layer-top" width={SIZE} height={SIZE} />
                  {DRAWINGS[index]}
                </g>
                <circle cx={LINK_X} cy={LINK_Y} r="6" />
              </g>
              {index > 0 && <line x1={LINK_X} x2={LINK_X} y1={LINK_Y - GAP} y2={LINK_Y - 6} />}
            </g>
          </g>
        ))}
      </svg>
    </section>
  )
}
