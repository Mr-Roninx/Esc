import { SchemaMigrator } from '@esc/dictionary'

export interface MigrateOptions {
  dryRun?: boolean
  force?: boolean
}

export async function cmdMigrate(options: MigrateOptions = {}): Promise<void> {
  const root = process.cwd()
  console.log('=== Esc Schema Migration Engine ===')

  const status = SchemaMigrator.canMigrate(root)
  console.log(`Current Schema Version: ${status.currentVersion}`)
  console.log(`Target Schema Version:  ${status.targetVersion}`)

  if (!status.canMigrate && !options.force) {
    console.log(`Status: ${status.reason ?? 'Already up to date'}`)
    return
  }

  if (options.dryRun) {
    console.log('\n[Dry Run Mode] Evaluating required migration operations...')
  } else {
    console.log('\nStarting migration process...')
  }

  const result = await SchemaMigrator.migrate(root, options)

  if (result.success) {
    console.log(`\n[SUCCESS] ${result.message}`)
    if (result.backupPath) {
      console.log(`Backup preserved at: ${result.backupPath}`)
    }
    console.log(`Updated files: ${result.migratedFiles.join(', ')}`)
    console.log(`Total modifications: ${result.changesCount}`)
  } else {
    console.error(`\n[FAILED] ${result.message}`)
    process.exit(1)
  }
}
