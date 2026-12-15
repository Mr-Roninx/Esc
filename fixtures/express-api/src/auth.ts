import type { NextFunction, Request, Response } from 'express'
import { getSession } from './session'

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const session = await getSession(req)
  if (!session) {
    return res.status(401).json({ error: 'Unauthorized' })
  }
  ;(req as Request & { session?: unknown }).session = session
  next()
}

export function requireRole(role: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const session = (req as Request & { session?: { role?: string } }).session
    if (!session || session.role !== role) {
      return res.status(403).json({ error: 'Forbidden' })
    }
    next()
  }
}
