import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DB, Graph, JsonlStore, scanManifests } from '@esc/dictionary'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'

describe('Java & Kotlin Adapters + Cross-Stack Flutter -> Java Wiring', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-java-kt-'))
    process.chdir(tmpDir)
  })

  afterEach(() => {
    process.chdir(origCwd)
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // ignore transient Windows locks
    }
  })

  it('maps Spring Boot Java controllers, JPA entities, package imports, auth signals, and cross-stack Flutter UI calls end-to-end', async () => {
    fs.mkdirSync(path.join(tmpDir, 'apps', 'nurse_flutter', 'lib', 'screens'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'services', 'core', 'src', 'main', 'java', 'com', 'dialytiq', 'entity'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'services', 'core', 'src', 'main', 'java', 'com', 'dialytiq', 'repo'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'services', 'core', 'src', 'main', 'java', 'com', 'dialytiq', 'controller'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'apps', 'nurse_flutter', 'pubspec.yaml'),
      `name: nurse_flutter\ndependencies:\n  flutter:\n    sdk: flutter\n  dio: ^5.4.0\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'apps', 'nurse_flutter', 'lib', 'screens', 'dialysis_screen.dart'),
      `import 'package:flutter/material.dart';\nclass DialysisScreen extends StatelessWidget {\n  Widget build(BuildContext context) {\n    return ElevatedButton(onPressed: () { dio.post('/api/sessions'); }, child: Text('Start'));\n  }\n}\n`,
    )

    fs.writeFileSync(
      path.join(tmpDir, 'services', 'core', 'pom.xml'),
      `<project><dependencies><dependency><groupId>org.springframework.boot</groupId><artifactId>spring-boot-starter-web</artifactId><version>4.2.0</version></dependency></dependencies></project>`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'services', 'core', 'src', 'main', 'java', 'com', 'dialytiq', 'entity', 'DialysisSession.java'),
      `package com.dialytiq.entity;\nimport jakarta.persistence.Entity;\nimport jakarta.persistence.Table;\n@Entity\n@Table(name = "dialysis_session")\npublic class DialysisSession {\n  private String id;\n  private Integer ultrafiltrationMl;\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'services', 'core', 'src', 'main', 'java', 'com', 'dialytiq', 'repo', 'SessionRepository.java'),
      `package com.dialytiq.repo;\nimport com.dialytiq.entity.DialysisSession;\npublic interface SessionRepository extends JpaRepository<DialysisSession, String> {}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'services', 'core', 'src', 'main', 'java', 'com', 'dialytiq', 'controller', 'SessionController.java'),
      `package com.dialytiq.controller;\nimport com.dialytiq.repo.SessionRepository;\n@RestController\n@RequestMapping("/api/sessions")\npublic class SessionController {\n  @Value("\${JWT_SECRET}") private String secret;\n  @PostMapping\n  @PreAuthorize("hasRole('NURSE')")\n  public Object startSession() {\n    return repo.save(null);\n  }\n}\n`,
    )

    const manifest = scanManifests(tmpDir)
    expect(manifest.project.languages).toEqual(expect.arrayContaining(['flutter', 'java']))

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })

    const store = new JsonlStore(tmpDir)
    const routeNode = store.getNode('route:POST:/api/sessions') as any
    expect(routeNode).toBeDefined()
    expect(routeNode.auth).toBe('role-checked')

    expect(store.getNode('table:dialysis_session')).toBeDefined()
    expect(
      store.getEdges('reads').some(
        (e) =>
          e.from === 'file:services/core/src/main/java/com/dialytiq/repo/SessionRepository.java' &&
          e.to === 'table:dialysis_session' &&
          e.resolved === true,
      ),
    ).toBe(true)
    expect(store.getNode('config:JWT_SECRET')).toBeDefined()

    // Cross-stack Flutter component -> Java Spring Boot controller route edge resolved cleanly
    expect(
      store.getEdges('invokes').some(
        (e) =>
          e.from === 'component:apps/nurse_flutter/lib/screens/dialysis_screen.dart#DialysisScreen' &&
          e.to === 'route:POST:/api/sessions' &&
          e.resolved === true,
      ),
    ).toBe(true)

    // Java package import resolution
    expect(
      store.getEdges('imports').some(
        (e) =>
          e.from === 'file:services/core/src/main/java/com/dialytiq/controller/SessionController.java' &&
          e.to === 'file:services/core/src/main/java/com/dialytiq/repo/SessionRepository.java',
      ),
    ).toBe(true)

    // Unified 3D graph referential integrity + Z=0/1/2 placement
    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      const nodes3D = db.getNodes3D()
      const edges3D = db.getEdges3D()
      const ids = new Set(nodes3D.map((n) => n.id))
      expect(nodes3D.find((n) => n.id === 'component:apps/nurse_flutter/lib/screens/dialysis_screen.dart#DialysisScreen')?.z).toBe(0)
      expect(nodes3D.find((n) => n.id === 'route:POST:/api/sessions')?.z).toBe(1)
      expect(nodes3D.find((n) => n.id === 'table:dialysis_session')?.z).toBe(2)
      for (const e of edges3D) {
        expect(ids.has(e.from_id)).toBe(true)
        expect(ids.has(e.to_id)).toBe(true)
      }
      const graph = new Graph()
      for (const n of nodes3D) {
        graph.addNode3D({
          id: n.id,
          layer: n.layer,
          type: n.type,
          label: n.label,
          coordinates: { x: n.x, y: n.y, z: n.z },
          filePath: n.file,
          line: n.line,
          metadata: {},
        })
      }
      for (const e of edges3D) {
        graph.addEdge3D({ from: e.from_id, to: e.to_id, kind: e.kind, label: e.label })
      }
      expect(graph.findPath('component:apps/nurse_flutter/lib/screens/dialysis_screen.dart#DialysisScreen', 'route:POST:/api/sessions')).toBeTruthy()
    } finally {
      db.close()
    }
  })

  it('extracts Kotlin Ktor routes, Jetpack Compose screens, Retrofit interfaces, and Exposed tables', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src', 'main', 'kotlin', 'com', 'app'), { recursive: true })
    fs.writeFileSync(
      path.join(tmpDir, 'build.gradle.kts'),
      `dependencies {\n  implementation("io.ktor:ktor-server-core:2.3.10")\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'main', 'kotlin', 'com', 'app', 'UsersTable.kt'),
      `package com.app\nobject UsersTable : Table("users") {\n  val id = integer("id")\n  val email = varchar("email", 120)\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'main', 'kotlin', 'com', 'app', 'Routes.kt'),
      `package com.app\nimport com.app.UsersTable\nfun Application.configureRouting() {\n  routing {\n    authenticate("auth-jwt") {\n      route("/api/users") {\n        get("/me") { }\n        post("/create") { }\n      }\n    }\n  }\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'main', 'kotlin', 'com', 'app', 'UserApi.kt'),
      `package com.app\ninterface UserApi {\n  @POST("/api/users/create")\n  suspend fun createUser()\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'main', 'kotlin', 'com', 'app', 'UserScreen.kt'),
      `package com.app\n@Composable\nfun UserScreen() {\n  Button(onClick = {}) { Text("Create User") }\n}\n`,
    )

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })

    const store = new JsonlStore(tmpDir)
    expect(store.getNode('table:users')).toBeDefined()
    const postRoute = store.getNode('route:POST:/api/users/create') as any
    expect(postRoute).toBeDefined()
    expect(postRoute.auth).toBe('session')
    expect(store.getNode('component:src/main/kotlin/com/app/UserScreen.kt#UserScreen')).toBeDefined()
    expect(
      store.getEdges('invokes').some(
        (e) => e.from === 'file:src/main/kotlin/com/app/UserApi.kt' && e.to === 'route:POST:/api/users/create' && e.resolved === true,
      ),
    ).toBe(true)
  })
})
