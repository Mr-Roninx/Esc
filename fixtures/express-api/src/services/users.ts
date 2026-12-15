import Database from 'better-sqlite3'

const db = new Database(process.env.DATABASE_URL || ':memory:')

export interface NewUser {
  email: string
  name: string
  tenantId: string
}

export async function createUser(input: NewUser) {
  if (!input.email) {
    throw new Error('email is required')
  }
  if (!input.tenantId) {
    throw new Error('tenantId is required')
  }
  const statement = db.prepare(
    'INSERT INTO users (email, name, tenant_id) VALUES (?, ?, ?)'
  )
  const result = statement.run(input.email, input.name, input.tenantId)
  return { id: result.lastInsertRowid, ...input }
}
