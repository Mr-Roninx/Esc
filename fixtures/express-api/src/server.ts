import express from 'express'
import { healthRouter } from './routes/health'
import { usersRouter } from './routes/users'
import { adminRouter } from './routes/admin'

const app = express()
const port = Number(process.env.PORT || 3000)
const databaseUrl = process.env.DATABASE_URL
const jwtSecret = process.env.JWT_SECRET

app.use(express.json())
app.use(healthRouter)
app.use(usersRouter)
app.use(adminRouter)

app.listen(port, () => {
  console.log(`Express API listening on ${port}`)
})

export { app, databaseUrl, jwtSecret }
