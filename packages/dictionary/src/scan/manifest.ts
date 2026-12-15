import * as fs from 'fs'
import * as path from 'path'
import { ProjectNode, ExternalNode } from '../model/node-types'

export interface ManifestScanResult {
  project: ProjectNode
  externals: ExternalNode[]
  pathAliases: Map<string, string[]>
  entryPoints: string[]
  dartPackages?: Map<string, string>
  goModules?: Array<{ modulePath: string; rootDir: string }>
}

export function scanManifests(projectRoot: string): ManifestScanResult {
  const root = path.resolve(projectRoot)
  const externals: ExternalNode[] = []
  const pathAliases = new Map<string, string[]>()
  const entryPoints: string[] = []
  const languages = new Set<string>()
  const dartPackages = new Map<string, string>()
  const goModules: Array<{ modulePath: string; rootDir: string }> = []
  const seenExternalIds = new Set<string>()
  const addExternal = (name: string, version: string = '*') => {
    const clean = name.trim()
    if (!clean) return
    const id = `external:${clean}`
    if (seenExternalIds.has(id)) return
    seenExternalIds.add(id)
    externals.push({ id, kind: 'external', name: clean, version: version.trim() || '*', source: 'parsed' })
  }

  let projectName = path.basename(root)

  // 1. Scan package.json (Node.js / TypeScript / JavaScript)
  const packageJsonPath = path.join(root, 'package.json')
  if (fs.existsSync(packageJsonPath)) {
    languages.add('javascript')
    try {
      const pkg = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'))
      if (pkg.name) projectName = pkg.name

      // Entry points
      if (pkg.main) entryPoints.push(pkg.main)
      if (pkg.module) entryPoints.push(pkg.module)
      if (pkg.bin) {
        if (typeof pkg.bin === 'string') {
          entryPoints.push(pkg.bin)
        } else if (typeof pkg.bin === 'object') {
          entryPoints.push(...Object.values(pkg.bin as Record<string, string>))
        }
      }

      // Dependencies
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
      if (deps['react-native'] || deps['expo']) {
        languages.add('react-native')
      }
      for (const [name, version] of Object.entries(deps)) {
        addExternal(name, String(version))
      }
    } catch {
      // Ignore JSON parse errors in malformed package.json
    }
  }

  // 2. Scan tsconfig.json (TypeScript path mappings)
  const tsconfigPath = path.join(root, 'tsconfig.json')
  if (fs.existsSync(tsconfigPath)) {
    languages.add('typescript')
    try {
      const tsconfigContent = fs.readFileSync(tsconfigPath, 'utf-8')
      // Strip comments for basic JSON parsing
      const cleanJson = tsconfigContent.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, '')
      const tsconfig = JSON.parse(cleanJson)
      const compilerOptions = tsconfig.compilerOptions || {}
      const paths = compilerOptions.paths || {}
      for (const [alias, targets] of Object.entries(paths)) {
        if (Array.isArray(targets)) {
          pathAliases.set(alias.replace(/\*$/, ''), targets.map((t: string) => t.replace(/\*$/, '')))
        }
      }
    } catch {
      // Ignore malformed tsconfig
    }
  }

  // 3. Scan pyproject.toml / requirements.txt / setup.py (Python)
  const pyprojectPath = path.join(root, 'pyproject.toml')
  const reqsPath = path.join(root, 'requirements.txt')
  if (fs.existsSync(pyprojectPath) || fs.existsSync(reqsPath)) {
    languages.add('python')
    if (fs.existsSync(reqsPath)) {
      try {
        const lines = fs.readFileSync(reqsPath, 'utf-8').split('\n')
        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith('#')) continue
          const match = trimmed.match(/^([A-Za-z0-9_.-]+)(?:[=><~]+(.+))?/)
          if (match) {
            externals.push({
              id: `external:${match[1]}`,
              kind: 'external',
              name: match[1],
              version: match[2] || '*',
              source: 'parsed',
            })
          }
        }
      } catch {
        // Ignore
      }
    }
  }

  // 4. Scan go.mod (Go - root and nested module manifests)
  const parseGoMod = (modFile: string, relDir: string) => {
    if (!fs.existsSync(modFile)) return
    languages.add('go')
    try {
      const lines = fs.readFileSync(modFile, 'utf-8').split('\n')
      let inRequireBlock = false
      for (const rawLine of lines) {
        const line = rawLine.replace(/\/\/.*$/, '').trim()
        if (!line) continue
        const modMatch = line.match(/^module\s+([^\s]+)/)
        if (modMatch) {
          goModules.push({ modulePath: modMatch[1], rootDir: relDir })
          if (relDir === '.' && projectName === path.basename(root)) {
            projectName = path.basename(modMatch[1]) || projectName
          }
          continue
        }
        if (/^require\s*\($/.test(line)) {
          inRequireBlock = true
          continue
        }
        if (inRequireBlock) {
          if (line === ')') {
            inRequireBlock = false
            continue
          }
          const depMatch = line.match(/^([^\s]+)\s+([^\s]+)/)
          if (depMatch) addExternal(depMatch[1], depMatch[2])
          continue
        }
        const singleReq = line.match(/^require\s+([^\s]+)\s+([^\s]+)/)
        if (singleReq) addExternal(singleReq[1], singleReq[2])
      }
    } catch {
      // Ignore
    }
  }
  parseGoMod(path.join(root, 'go.mod'), '.')

  // 5. Scan pubspec.yaml (Flutter / Dart), pom.xml (Java), build.gradle(.kts) (Java / Kotlin), app.json (React Native)
  const parsePubspec = (pubPath: string, relDir: string) => {
    if (!fs.existsSync(pubPath)) return
    languages.add('dart')
    try {
      const content = fs.readFileSync(pubPath, 'utf-8')
      const nameMatch = content.match(/^name\s*:\s*([a-zA-Z0-9_]+)/m)
      if (nameMatch) {
        dartPackages.set(nameMatch[1], relDir === '.' ? '' : relDir)
        if (relDir === '.' && projectName === path.basename(root)) projectName = nameMatch[1]
      }
      if (/^\s*flutter\s*:/m.test(content)) languages.add('flutter')
      let inDeps = false
      for (const rawLine of content.split('\n')) {
        const line = rawLine.replace(/#.*$/, '')
        if (/^(?:dependencies|dev_dependencies)\s*:\s*$/.test(line.trim())) {
          inDeps = true
          continue
        }
        if (/^[a-zA-Z0-9_]+\s*:/.test(line)) {
          inDeps = false
        }
        if (inDeps) {
          const depMatch = line.match(/^\s{2}([a-zA-Z0-9_]+)\s*:\s*(.*)$/)
          if (depMatch && depMatch[1] !== 'flutter' && depMatch[1] !== 'sdk') {
            addExternal(depMatch[1], depMatch[2] || '*')
          }
        }
      }
    } catch {
      // Ignore
    }
  }
  parsePubspec(path.join(root, 'pubspec.yaml'), '.')

  const parsePomOrGradle = (dir: string) => {
    const pomPath = path.join(dir, 'pom.xml')
    if (fs.existsSync(pomPath)) {
      languages.add('java')
      try {
        const xml = fs.readFileSync(pomPath, 'utf-8')
        const depMatches = xml.matchAll(/<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>[\s\S]*?<artifactId>([^<]+)<\/artifactId>(?:[\s\S]*?<version>([^<]+)<\/version>)?[\s\S]*?<\/dependency>/g)
        for (const m of depMatches) {
          addExternal(`${m[1].trim()}:${m[2].trim()}`, m[3]?.trim() || '*')
        }
      } catch {
        // Ignore
      }
    }
    for (const gradleName of ['build.gradle.kts', 'build.gradle']) {
      const gp = path.join(dir, gradleName)
      if (!fs.existsSync(gp)) continue
      try {
        const g = fs.readFileSync(gp, 'utf-8')
        if (gradleName.endsWith('.kts') || /kotlin/i.test(g)) languages.add('kotlin')
        languages.add('java')
        for (const m of g.matchAll(/(?:implementation|api|compileOnly|runtimeOnly|testImplementation|ksp|kapt)\s*\(?\s*['"]([^'"]+)['"]\s*\)?/g)) {
          const parts = m[1].split(':')
          addExternal(parts.length >= 2 ? `${parts[0]}:${parts[1]}` : m[1], parts[2] || '*')
        }
      } catch {
        // Ignore
      }
    }
  }
  parsePomOrGradle(root)

  // Check 1-level monorepo subdirs (e.g. apps/*, services/*, packages/*, backend, mobile) for polyglot manifests
  for (const parent of ['', 'apps', 'services', 'packages']) {
    const base = parent ? path.join(root, parent) : root
    if (!fs.existsSync(base)) continue
    try {
      for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.startsWith('.') || entry.name === 'node_modules') continue
        const subDir = path.join(base, entry.name)
        const relDir = path.relative(root, subDir).replace(/\\/g, '/')
        parseGoMod(path.join(subDir, 'go.mod'), relDir)
        parsePubspec(path.join(subDir, 'pubspec.yaml'), relDir)
        parsePomOrGradle(subDir)
      }
    } catch {
      // Ignore
    }
  }

  // Ensure default entry points if none found
  if (entryPoints.length === 0) {
    for (const candidate of [
      'src/index.ts', 'src/index.js', 'src/main.ts', 'index.ts', 'index.js',
      'main.py', 'main.go', 'lib/main.dart',
      'src/main/java/Application.java', 'src/main/kotlin/Application.kt',
    ]) {
      if (fs.existsSync(path.join(root, candidate))) {
        entryPoints.push(candidate)
      }
    }
  }

  const project: ProjectNode = {
    id: `project:${projectName}`,
    kind: 'project',
    name: projectName,
    languages: Array.from(languages),
    entryPoints,
    escVersion: '0.0.1',
    source: 'parsed',
  }

  return {
    project,
    externals,
    pathAliases,
    entryPoints,
    dartPackages,
    goModules,
  }
}
