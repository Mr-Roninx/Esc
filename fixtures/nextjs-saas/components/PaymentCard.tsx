'use client'

import { useState } from 'react'

export function PaymentCard() {
  const [plan, setPlan] = useState('pro')

  async function upgrade() {
    await fetch('/api/billing/checkout', { method: 'POST' })
    setPlan('enterprise')
  }

  return (
    <section title="Billing plan">
      <p>Current plan: {plan}</p>
      <button onClick={upgrade}>Upgrade to enterprise</button>
    </section>
  )
}
