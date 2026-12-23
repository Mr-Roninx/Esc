import { useState } from 'react'

/** Based on fixtures/nextjs-saas, where dashboard/page.tsx renders PaymentCard. */
export function FeaturesSwitch() {
  const [on, setOn] = useState(false)

  return (
    <section
      id="capabilities"
      className="esc-ui section features-switch"
      data-on={on || undefined}
      aria-labelledby="features-title"
    >
      <h2 id="features-title">Give your AI the map.</h2>
      <button type="button" role="switch" aria-checked={on} aria-label="Esc" onClick={() => setOn(!on)}>
        <span className="switch-track" aria-hidden="true">
          <span className="switch-flood" />
          <span className="switch-knob" />
        </span>
        <span aria-hidden="true">Esc {on ? 'on' : 'off'}</span>
      </button>

      <div className="switch-demo">
        <div className="switch-code">
          <p className="switch-ask">“Rename PaymentCard to BillingCard.”</p>
          <p className="switch-file">
            <span>PaymentCard.tsx</span>
            <code>function BillingCard()</code>
          </p>
          <span className="switch-link" aria-hidden="true" />
          <p className="switch-file is-page">
            <span>dashboard/page.tsx</span>
            <code key={String(on)}>{on ? '<BillingCard />' : '<PaymentCard />'}</code>
          </p>
        </div>

        <div className="switch-app">
          <p className="switch-app-bar">
            <span>Dashboard</span>
            <strong role="status">{on ? 'Works' : 'Broken'}</strong>
          </p>
          <div className="switch-app-body" aria-hidden="true">
            <div className="switch-slot">
              <div className="switch-card">
                <span>Billing plan</span>
                <b>Pro</b>
                <i>Upgrade to enterprise</i>
              </div>
            </div>
            <div className="switch-rows">
              {[78, 56, 88, 64, 72].map((width) => (
                <span key={width} style={{ width: `${width}%` }} />
              ))}
            </div>
          </div>
        </div>
      </div>
      <p className="switch-note">Example. Works with Cursor, Claude Code, VS Code and Antigravity.</p>
    </section>
  )
}
