import { Router } from 'express'
import { requireAuth } from '../auth'
import { createUser } from '../services/users'

export const usersRouter = Router()

usersRouter.get('/api/users', requireAuth, async (_req, res) => {
  res.json([])
})

usersRouter.delete('/api/users/:id', requireAuth, async (req, res) => {
  res.json({ deleted: req.params.id })
})

usersRouter.post('/api/users', requireAuth, async (req, res) => {
  const user = await createUser(req.body)
  res.status(201).json(user)
})
