import type { Database } from 'better-sqlite3'

type Value = string | number | null
type Row = Value[]

interface Table {
  columns: string[]
  /** Rows are told apart by the first column. Without it, every column counts. */
  keyed?: boolean
}

/** The tables that are worked out from the map. The order matters: other tables refer to `files`. */
const TABLES = {
  files: { columns: ['path', 'hash', 'size', 'status'], keyed: true },
  symbols: { columns: ['file', 'name', 'kind', 'signature', 'start_line', 'end_line', 'hash'] },
  routes: { columns: ['method', 'path', 'file', 'handler', 'auth', 'line'] },
  models: { columns: ['name', 'file', 'tables', 'columns', 'tenant_key'] },
  auth_signals: { columns: ['type', 'name', 'file', 'line', 'auth_level'] },
  env_vars: { columns: ['name', 'file', 'usage', 'line'], keyed: true },
  edges: { columns: ['from_file', 'to_file', 'kind', 'evidence', 'confidence'] },
  flow_definitions: { columns: ['id', 'name', 'trigger', 'file', 'line', 'mermaid_chart', 'steps_json'], keyed: true },
  graph_nodes_3d: { columns: ['id', 'layer', 'type', 'label', 'x', 'y', 'z', 'file', 'line', 'metadata'], keyed: true },
  graph_edges_3d: { columns: ['id', 'from_id', 'to_id', 'kind', 'label', 'metadata'], keyed: true },
  architecture_rules: {
    columns: ['id', 'rule_id', 'severity', 'title', 'description', 'pattern_type', 'spec', 'exceptions'],
    keyed: true,
  },
} satisfies Record<string, Table>

type TableName = keyof typeof TABLES

interface Card {
  id: string
  type: string
  title: string
  content: string
  hash: string
  confidence: number
}

/**
 * Collects everything the database should hold, then writes only what is different.
 * The result is the same as writing it all again, but a small edit stays a small write.
 */
export class Projection {
  private readonly rows = new Map<TableName, Row[]>()
  private readonly cards = new Map<string, Card>()

  add(table: TableName, ...row: Row): void {
    const rows = this.rows.get(table)
    if (rows) rows.push(row)
    else this.rows.set(table, [row])
  }

  addCard(card: Card): void {
    this.cards.set(card.id, card)
  }

  addNode3D(id: string, layer: string, type: string, label: string, x: number, y: number, z: number, file: string, line: number, metadata: object): void {
    this.add('graph_nodes_3d', id, layer, type, label, x, y, z, file, line, JSON.stringify(metadata))
  }

  addEdge3D(from: string, to: string, kind: string, label: string = kind): void {
    this.add('graph_edges_3d', `${from}->${to}->${kind}`, from, to, kind, label, '{}')
  }

  /** Run this inside a transaction, so nobody reads a half-written map. */
  writeTo(db: Database, saveCard: (card: Card) => void): void {
    for (const name of Object.keys(TABLES) as TableName[]) {
      const table: Table = TABLES[name]
      const wanted = this.rows.get(name) ?? []
      if (table.keyed) this.writeKeyed(db, name, table.columns, wanted)
      else this.writeList(db, name, table.columns, wanted)
    }
    this.writeCards(db, saveCard)
  }

  private writeKeyed(db: Database, table: TableName, columns: string[], wanted: Row[]): void {
    const present = new Map(
      (db.prepare(`SELECT ${columns.join(', ')} FROM ${table}`).raw().all() as Row[]).map((row) => [row[0], JSON.stringify(row)])
    )
    const rows = new Map(wanted.map((row) => [row[0], row]))

    const remove = db.prepare(`DELETE FROM ${table} WHERE ${columns[0]} = ?`)
    for (const key of present.keys()) if (!rows.has(key)) remove.run(key)

    // Updated in place: replacing a row in `files` would also delete everything that refers to it
    const extra = table === 'files' ? ['mtime'] : []
    const all = [...columns, ...extra]
    const save = db.prepare(
      `INSERT INTO ${table} (${all.join(', ')}) VALUES (${all.map(() => '?').join(', ')}) ` +
        `ON CONFLICT(${columns[0]}) DO UPDATE SET ${all.slice(1).map((column) => `${column} = excluded.${column}`).join(', ')}`
    )
    for (const [key, row] of rows) {
      if (present.get(key) !== JSON.stringify(row)) save.run(...row, ...(extra.length > 0 ? [Date.now()] : []))
    }
  }

  private writeList(db: Database, table: TableName, columns: string[], wanted: Row[]): void {
    const present = new Map<string, Value[]>()
    for (const [id, ...row] of db.prepare(`SELECT id, ${columns.join(', ')} FROM ${table}`).raw().all() as Row[]) {
      const key = JSON.stringify(row)
      const ids = present.get(key)
      if (ids) ids.push(id)
      else present.set(key, [id])
    }
    const missing = wanted.filter((row) => present.get(JSON.stringify(row))?.pop() === undefined)

    const remove = db.prepare(`DELETE FROM ${table} WHERE id = ?`)
    for (const ids of present.values()) for (const id of ids) remove.run(id)
    const insert = db.prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    for (const row of missing) insert.run(...row)
  }

  private writeCards(db: Database, saveCard: (card: Card) => void): void {
    const present = new Map(
      (db.prepare('SELECT id, type, title, content, hash FROM cards').all() as Card[]).map((card) => [card.id, card])
    )
    for (const card of this.cards.values()) {
      const old = present.get(card.id)
      const same = old && old.type === card.type && old.title === card.title && old.content === card.content && old.hash === card.hash
      if (!same) saveCard(card)
    }
    // Cards of code that is gone. Others, such as decisions, are not part of the map
    for (const { id, type } of present.values()) {
      if (this.cards.has(id) || !/^(?:file|route|datastore|table):/.test(id)) continue
      db.prepare('DELETE FROM cards WHERE id = ?').run(id)
      db.prepare('DELETE FROM fts_content WHERE file = ? AND type = ?').run(id, type)
    }
  }
}
