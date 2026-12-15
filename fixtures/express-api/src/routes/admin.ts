import { Router } from 'express'
import { requireAuth, requireRole } from '../auth'

export const adminRouter = Router()

adminRouter.post('/api/admin/users', requireAuth, requireRole('admin'), async (req, res) => {
  res.status(201).json({ created: true, email: req.body.email })
})
