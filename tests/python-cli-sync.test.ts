import * as fs from 'fs'
import * as path from 'path'
import { describe, it, expect } from 'vitest'
import { DB, Graph, Packer, Scanner } from '@esc/dictionary'
import { syncFile } from '../packages/cli/src/commands/sync'
import { cleanup, makeTempProject } from './helpers'

describe('Python CLI sync', () => {
  it('indexes routes/models and removes facts when declarations disappear', async () => {
    const root = makeTempProject()
    const db = new DB(path.join(root, '.esc/database.sqlite'))
    try {
      const file = path.join(root, 'service.py')
      fs.writeFileSync(file, 'class Account(BaseModel):\n    tenant_id: str\n\n@router.get("/accounts")\ndef accounts():\n    return []\n')
      const scanner = new Scanner(root)
      const packer = new Packer(new Graph(), db)
      await syncFile(file, root, db, scanner, packer)
      expect(db.getRoutes().some(route => route.path === '/accounts')).toBe(true)
      expect(db.getModels().some(model => model.name === 'Account')).toBe(true)
      fs.writeFileSync(file, '# declarations removed\n')
      await syncFile(file, root, db, scanner, packer)
      expect(db.getRoutes()).toHaveLength(0)
      expect(db.getModels()).toHaveLength(0)
    } finally {
      db.close()
      cleanup(root)
    }
  })
})
