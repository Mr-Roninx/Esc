import * as fs from 'fs'
import * as path from 'path'

export interface HooksOptions {
  projectRoot?: string
}

export async function cmdHooks(action: string = 'status', options: HooksOptions = {}): Promise<void> {
  const projectRoot = options.projectRoot ? path.resolve(options.projectRoot) : process.cwd()
  const gitDir = path.join(projectRoot, '.git')
  const hooksDir = path.join(gitDir, 'hooks')
  const postCommitHook = path.join(hooksDir, 'post-commit')

  const isGitRepo = fs.existsSync(gitDir)

  switch (action) {
    case 'status': {
      console.log('=== Esc Git Hooks Status ===')
      if (!isGitRepo) {
        console.log('ℹ️  Current workspace is not a Git repository.')
        console.log('   Esc uses real-time filesystem watching (esc watch) with hash reconciliation.')
        return
      }
      const isInstalled = fs.existsSync(postCommitHook) && fs.readFileSync(postCommitHook, 'utf-8').includes('esc')
      console.log(`Git repository: ${projectRoot}`)
      console.log(`Post-commit hook: ${isInstalled ? '✅ INSTALLED' : '❌ NOT INSTALLED'}`)
      if (!isInstalled) {
        console.log('\nInstall hook with: esc hooks install')
      }
      break
    }
    case 'install': {
      if (!isGitRepo) {
        console.log('⚠️  Cannot install Git hooks: current directory is not a Git repository.')
        console.log('   Esc will run with continuous filesystem watching (esc watch) instead.')
        return
      }
      fs.mkdirSync(hooksDir, { recursive: true })
      const startMarker = '# >>> esc-auto-sync'
      const endMarker = '# <<< esc-auto-sync'
      const escBlock = [
        startMarker,
        'if command -v esc >/dev/null 2>&1; then',
        '  esc sync --no-llm >/dev/null 2>&1 &',
        'fi',
        endMarker,
      ].join('\n')

      let nextContent = `#!/bin/sh\n${escBlock}\n`
      if (fs.existsSync(postCommitHook)) {
        const existing = fs.readFileSync(postCommitHook, 'utf-8')
        if (existing.includes(startMarker) && existing.includes(endMarker)) {
          const pattern = new RegExp(`${startMarker}[\\s\\S]*?${endMarker}`)
          nextContent = existing.replace(pattern, escBlock)
        } else {
          nextContent = `${existing.trimEnd()}\n\n${escBlock}\n`
        }
      }

      fs.writeFileSync(postCommitHook, nextContent, { mode: 0o755 })
      console.log(`✅ Successfully installed Esc post-commit hook at: ${postCommitHook}`)
      break
    }
    case 'uninstall': {
      if (!fs.existsSync(postCommitHook)) {
        console.log('ℹ️  No Esc post-commit hook found to remove.')
        break
      }
      const startMarker = '# >>> esc-auto-sync'
      const endMarker = '# <<< esc-auto-sync'
      const existing = fs.readFileSync(postCommitHook, 'utf-8')
      if (existing.includes(startMarker) && existing.includes(endMarker)) {
        const stripped = existing
          .replace(new RegExp(`\\n?${startMarker}[\\s\\S]*?${endMarker}\\n?`), '\n')
          .trim()
        if (!stripped || stripped === '#!/bin/sh') {
          fs.unlinkSync(postCommitHook)
          console.log(`✅ Removed Esc post-commit hook from: ${postCommitHook}`)
        } else {
          fs.writeFileSync(postCommitHook, `${stripped}\n`, { mode: 0o755 })
          console.log(`✅ Removed Esc section while preserving existing hooks at: ${postCommitHook}`)
        }
      } else if (existing.includes('# Esc auto-sync post-commit hook')) {
        fs.unlinkSync(postCommitHook)
        console.log(`✅ Removed Esc post-commit hook from: ${postCommitHook}`)
      } else {
        console.log('ℹ️  Existing post-commit hook was not created by Esc; left untouched.')
      }
      break
    }
    default:
      console.log(`Usage: esc hooks [status|install|uninstall]`)
  }
}
