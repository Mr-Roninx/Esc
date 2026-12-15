import type { Request } from 'express'
import jwt from 'jsonwebtoken'

export interface Session {
  userId: string
  role: string
}

export async function getSession(req: Request): Promise<Session | null> {
  const header = req.headers.authorization
  if (!header) return null
  try {
    return jwt.verify(
      header.replace('Bearer ', ''),
      process.env.JWT_SECRET || 'dev-secret'
    ) as Session
  } catch {
    return null
  }
}
