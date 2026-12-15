'use client'

import { useState } from 'react'
import { PaymentCard } from '../../components/PaymentCard'

export default function DashboardPage() {
  const [users, setUsers] = useState<string[]>([])
  const [loading, setLoading] = useState(false)

  async function loadUsers() {
    setLoading(true)
    const response = await fetch('/api/users')
    const data = await response.json()
    setUsers(data.users)
    setLoading(false)
  }

  return (
    <main>
      <h1>Dashboard</h1>
      <PaymentCard />
      <button onClick={loadUsers} disabled={loading}>
        Refresh users
      </button>
      <ul>
        {users.map((user) => (
          <li key={user}>{user}</li>
        ))}
      </ul>
    </main>
  )
}
