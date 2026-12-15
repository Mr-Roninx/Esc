import * as fs from 'fs'
import * as path from 'path'
import { EvidenceItem } from '../model/evidence'
import { Edge } from '../model/edge-types'
import { DB } from '../store/db'

export interface MigrationResult {
  success: boolean
  fromVersion: number
  toVersion: number
  backupPath?: string
  migratedFiles: string[]
  changesCount: number
  message: string
}

export class SchemaMigrator {
  static readonly CURRENT_SCHEMA_VERSION = 4

  static getProjectSchemaVersion(root: string): number {
    const projectJsonPath = path.join(root, '.esc', 'project.json')
    if (!fs.existsSync(projectJsonPath)) return 1
    try {
      const data = JSON.parse(fs.readFileSync(projectJsonPath, 'utf-8'))
      return typeof data.schemaVersion === 'number' ? data.schemaVersion : 1
    } catch {
      return 1
    }
  }

  static canMigrate(root: string): {
    canMigrate: boolean
    currentVersion: number
    targetVersion: number
    reason?: string
  } {
    const currentVersion = this.getProjectSchemaVersion(root)
    const targetVersion = this.CURRENT_SCHEMA_VERSION

    if (currentVersion === targetVersion) {
      return {
        canMigrate: false,
        currentVersion,
        targetVersion,
        reason: `Schema is already at latest version (${targetVersion})`,
      }
    }

    if (currentVersion > targetVersion) {
      return {
        canMigrate: false,
        currentVersion,
        targetVersion,
        reason: `Project schema version (${currentVersion}) is newer than supported version (${targetVersion})`,
      }
    }

    return {
      canMigrate: true,
      currentVersion,
      targetVersion,
    }
  }

  static createBackup(root: string): string {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-')
    const backupDir = path.join(root, '.esc', 'backups', `v1.0-${timestamp}`)
    fs.mkdirSync(backupDir, { recursive: true })

    const graphDir = path.join(root, '.esc', 'graph')
    if (fs.existsSync(graphDir)) {
      const targetGraph = path.join(backupDir, 'graph')
      fs.mkdirSync(targetGraph, { recursive: true })
      for (const file of fs.readdirSync(graphDir)) {
        fs.copyFileSync(path.join(graphDir, file), path.join(targetGraph, file))
      }
    }

    const projectJson = path.join(root, '.esc', 'project.json')
    if (fs.existsSync(projectJson)) {
      fs.copyFileSync(projectJson, path.join(backupDir, 'project.json'))
    }

    const dbFile = path.join(root, '.esc', 'database.sqlite')
    if (fs.existsSync(dbFile)) {
      fs.copyFileSync(dbFile, path.join(backupDir, 'database.sqlite'))
    }

    return backupDir
  }

  static async migrate(
    root: string,
    options: { dryRun?: boolean; force?: boolean } = {}
  ): Promise<MigrationResult> {
    const check = this.canMigrate(root)
    if (!check.canMigrate && !options.force) {
      return {
        success: false,
        fromVersion: check.currentVersion,
        toVersion: check.targetVersion,
        migratedFiles: [],
        changesCount: 0,
        message: check.reason ?? 'Migration not required',
      }
    }

    const graphDir = path.join(root, '.esc', 'graph')
    if (!fs.existsSync(graphDir)) {
      return {
        success: false,
        fromVersion: check.currentVersion,
        toVersion: this.CURRENT_SCHEMA_VERSION,
        migratedFiles: [],
        changesCount: 0,
        message: '.esc/graph directory not found. Initialize Esc first with "esc init".',
      }
    }

    const newGraphFiles = ['tests.jsonl', 'rules.jsonl', 'observations.jsonl', 'nodes.jsonl', 'claims.jsonl']
    const edgesPath = path.join(graphDir, 'edges.jsonl')
    let edgesToBackfill = 0

    if (fs.existsSync(edgesPath)) {
      const content = fs.readFileSync(edgesPath, 'utf-8')
      const lines = content.split('\n').filter((l) => l.trim())
      for (const line of lines) {
        try {
          const edge = JSON.parse(line) as Edge
          if (!edge.evidence || edge.evidence.length === 0) {
            edgesToBackfill++
          }
        } catch {
          // ignore corrupted lines in check
        }
      }
    }

    if (options.dryRun) {
      return {
        success: true,
        fromVersion: check.currentVersion,
        toVersion: this.CURRENT_SCHEMA_VERSION,
        migratedFiles: [...newGraphFiles, 'edges.jsonl', 'project.json', 'database.sqlite'],
        changesCount: edgesToBackfill + newGraphFiles.length,
        message: `[DRY-RUN] Migration from v${check.currentVersion} to v${this.CURRENT_SCHEMA_VERSION} would create 3 new JSONL stores and backfill evidence on ${edgesToBackfill} edges.`,
      }
    }

    // 1. Perform Backup
    const backupPath = this.createBackup(root)

    const migratedFiles: string[] = []
    let changesCount = 0

    // 2. Ensure new jsonl files exist
    for (const file of newGraphFiles) {
      const filePath = path.join(graphDir, file)
      if (!fs.existsSync(filePath)) {
        fs.writeFileSync(filePath, '', 'utf-8')
        migratedFiles.push(`graph/${file}`)
        changesCount++
      }
    }

    // 2b. Ensure v1.3 directories and HEAD exist
    const v13Dirs = [
      path.join(root, '.esc', 'revisions'),
      path.join(root, '.esc', 'sync'),
      path.join(root, '.esc', 'tasks'),
    ]
    for (const d of v13Dirs) {
      if (!fs.existsSync(d)) {
        fs.mkdirSync(d, { recursive: true })
      }
    }

    // 3. Backfill evidence on edges.jsonl
    if (fs.existsSync(edgesPath)) {
      const content = fs.readFileSync(edgesPath, 'utf-8')
      const lines = content.split('\n').filter((l) => l.trim())
      const updatedEdges: Edge[] = []
      const corruptLines: string[] = []
      let updatedCount = 0

      for (const line of lines) {
        try {
          const edge = JSON.parse(line) as Edge
          if (!edge.evidence || edge.evidence.length === 0) {
            const fileRef = edge.from.startsWith('file:')
              ? edge.from.replace(/^file:/, '')
              : edge.from.startsWith('symbol:')
              ? edge.from.replace(/^symbol:/, '').split('#')[0]
              : edge.from

            const defaultEvidence: EvidenceItem = {
              kind: 'static',
              method: 'ast',
              file: fileRef,
              provenance: (edge.source as any) || 'parsed',
              verification: 'source_verified',
              confidence: 1.0,
              observed_at_revision: 1,
            }
            edge.evidence = [defaultEvidence]
            updatedCount++
          }
          if (edge.verification === undefined) {
            edge.verification = 'source_verified'
          }
          updatedEdges.push(edge)
        } catch {
          corruptLines.push(line)
        }
      }

      if (corruptLines.length > 0) {
        fs.writeFileSync(`${edgesPath}.corrupt`, corruptLines.join('\n') + '\n', 'utf-8')
      }

      if (updatedCount > 0) {
        const sorted = [...updatedEdges].sort((a, b) => {
          const aKey = `${a.from}->${a.to}->${a.kind}`
          const bKey = `${b.from}->${b.to}->${b.kind}`
          return aKey.localeCompare(bKey)
        })
        fs.writeFileSync(edgesPath, sorted.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf-8')
        migratedFiles.push('graph/edges.jsonl')
        changesCount += updatedCount
      }
    }

    // 4. Update .esc/project.json
    const projectJsonPath = path.join(root, '.esc', 'project.json')
    if (fs.existsSync(projectJsonPath)) {
      try {
        const projectData = JSON.parse(fs.readFileSync(projectJsonPath, 'utf-8'))
        projectData.schemaVersion = this.CURRENT_SCHEMA_VERSION
        projectData.escVersion = '1.3.0'
        projectData.migratedAt = new Date().toISOString()
        fs.writeFileSync(projectJsonPath, JSON.stringify(projectData, null, 2), 'utf-8')
        migratedFiles.push('project.json')
        changesCount++
      } catch (err) {
        return {
          success: false,
          fromVersion: check.currentVersion,
          toVersion: this.CURRENT_SCHEMA_VERSION,
          backupPath,
          migratedFiles,
          changesCount,
          message: `Migration failed reading project.json: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    }

    // 5. Run SQLite migrations
    const dbPath = path.join(root, '.esc', 'database.sqlite')
    if (fs.existsSync(dbPath)) {
      try {
        const db = new DB(dbPath)
        db.close()
        migratedFiles.push('database.sqlite')
      } catch (err) {
        return {
          success: false,
          fromVersion: check.currentVersion,
          toVersion: this.CURRENT_SCHEMA_VERSION,
          backupPath,
          migratedFiles,
          changesCount,
          message: `Migration failed upgrading SQLite database: ${err instanceof Error ? err.message : String(err)}`,
        }
      }
    }

    return {
      success: true,
      fromVersion: check.currentVersion,
      toVersion: this.CURRENT_SCHEMA_VERSION,
      backupPath,
      migratedFiles,
      changesCount,
      message: `Successfully migrated Esc store to schema v${this.CURRENT_SCHEMA_VERSION}. Backed up prior version to ${backupPath}.`,
    }
  }
}
