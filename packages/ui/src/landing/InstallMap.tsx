import { useState } from 'react'
import { SITE } from '../site'
import { CopyButton } from './CopyButton'

const INSTALL = SITE.installUrl && `npm install -g ${SITE.installUrl}`

/** Results are from running these commands on a copy of fixtures/nextjs-saas. */
const STEPS = [
  { command: 'esc init --yes', name: 'Add', result: 'Esc is ready.' },
  { command: 'esc sync', name: 'Map', result: '57 parts mapped.' },
  { command: 'esc blast "PaymentCard"', name: 'Check', result: '1 part affected.' },
]

const COLUMNS = 19
const PARTS = 57
const START = 28 // the middle tile
const distance = (index: number) =>
  Math.hypot((index % COLUMNS) - (START % COLUMNS), Math.floor(index / COLUMNS) - Math.floor(START / COLUMNS))

/** The tile nearest the middle, to match the sample result. */
const AFFECTED = new Set(
  Array.from({ length: PARTS }, (_, index) => index)
    .filter((index) => index !== START)
    .sort((a, b) => distance(a) - distance(b))
    .slice(0, 1)
)

export function InstallMap() {
  const [active, setActive] = useState(1)
  const step = STEPS[active]

  const tile = (index: number) => {
    if (active === 0) return 'empty'
    if (active === 1) return 'mapped'
    return index === START ? 'start' : AFFECTED.has(index) ? 'mapped' : 'quiet'
  }

  return (
    <section id="install" className="esc-ui section install-map" aria-labelledby="install-title">
      <div className="map-head">
        <h2 id="install-title">Watch it map.</h2>
        <div className="map-steps" role="group" aria-label="Setup steps">
          {STEPS.map((item, index) => (
            <button key={item.name} type="button" aria-pressed={index === active} onClick={() => setActive(index)}>
              {item.name}
            </button>
          ))}
        </div>
      </div>
      {INSTALL && (
        <p className="map-command map-install">
          <span>First, install it.</span>
          <code>{INSTALL}</code>
          <CopyButton text={INSTALL} label="Copy the install command" />
        </p>
      )}
      <div className="map-tiles" aria-hidden="true">
        {Array.from({ length: PARTS }, (_, index) => (
          <i key={index} data-state={tile(index)} style={{ '--d': distance(index) } as React.CSSProperties} />
        ))}
      </div>
      <div className="map-foot">
        <p className="map-command">
          <code>{step.command}</code>
          <CopyButton key={step.command} text={step.command} label={`Copy ${step.command}`} />
        </p>
        <p className="map-result" role="status">
          {step.result}
        </p>
      </div>
      <p className="install-note">Sample results. Needs Node.js 20 or newer. Your code stays on your computer.</p>
    </section>
  )
}
