import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import { DB, JsonlStore, FlutterAdapter, FrontendAdapter, scanManifests } from '@esc/dictionary'
import { cmdInit } from '../packages/cli/src/commands/init'
import { cmdScan } from '../packages/cli/src/commands/scan'

describe('Flutter/Dart & React Native Adapters', () => {
  let tmpDir: string
  let origCwd: string

  beforeEach(() => {
    origCwd = process.cwd()
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'esc-flutter-rn-'))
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

  it('extracts Flutter widgets, GoRouter pages, Drift tables, Dio invocations, and pubspec package imports', async () => {
    fs.mkdirSync(path.join(tmpDir, 'lib', 'screens'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'lib', 'services'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'lib', 'data'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'pubspec.yaml'),
      `name: sathi_app\nversion: 1.0.0\ndependencies:\n  flutter:\n    sdk: flutter\n  dio: ^5.4.0\n  go_router: ^14.0.0\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'lib', 'data', 'session_table.dart'),
      `import 'package:drift/drift.dart';\nclass DialysisSessions extends Table {\n  TextColumn get id => text()();\n  IntColumn get durationMinutes => integer()();\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'lib', 'services', 'session_api.dart'),
      `import 'package:dio/dio.dart';\nimport 'package:flutter_secure_storage/flutter_secure_storage.dart';\nclass SessionApi {\n  final FlutterSecureStorage storage = const FlutterSecureStorage();\n  Future<void> createSession(Dio dio) async {\n    await dio.post('/api/sessions');\n  }\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'lib', 'screens', 'home_screen.dart'),
      `import 'package:flutter/material.dart';\nimport 'package:go_router/go_router.dart';\nimport 'package:sathi_app/services/session_api.dart';\n\nclass HomeScreen extends StatelessWidget {\n  const HomeScreen({super.key});\n  Widget build(BuildContext context) {\n    return ElevatedButton(onPressed: () { dio.post('/api/sessions'); }, child: Text('Start Session'));\n  }\n}\n\nfinal router = GoRouter(routes: [\n  GoRoute(path: '/home', builder: (ctx, st) => HomeScreen()),\n]);\n`,
    )

    const manifest = scanManifests(tmpDir)
    expect(manifest.project.languages).toContain('flutter')
    expect(manifest.externals.some((e) => e.name === 'dio')).toBe(true)

    const adapter = new FlutterAdapter()
    expect(adapter.supports({ filePath: 'lib/screens/home_screen.dart', extension: '.dart' }).supported).toBe(true)

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })

    const store = new JsonlStore(tmpDir)
    expect(store.getNode('component:lib/screens/home_screen.dart#HomeScreen')).toBeDefined()
    expect(store.getNode('page:/home')).toBeDefined()
    expect(store.getNode('table:DialysisSessions')).toBeDefined()

    // package:sathi_app/services/session_api.dart resolves to lib/services/session_api.dart
    expect(
      store.getEdges('imports').some(
        (e) => e.from === 'file:lib/screens/home_screen.dart' && e.to === 'file:lib/services/session_api.dart',
      ),
    ).toBe(true)
    expect(
      store.getEdges('invokes').some(
        (e) => e.from === 'component:lib/screens/home_screen.dart#HomeScreen' && e.to === 'route:POST:/api/sessions',
      ),
    ).toBe(true)
  })

  it('extracts React Native screens, Pressable triggers, NativeModules, SecureStore, and platform extensions', async () => {
    fs.mkdirSync(path.join(tmpDir, 'src', 'screens'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'src', 'components'), { recursive: true })
    fs.mkdirSync(path.join(tmpDir, 'app', 'api', 'orders'), { recursive: true })

    fs.writeFileSync(
      path.join(tmpDir, 'package.json'),
      JSON.stringify({ name: 'rn-mobile', dependencies: { 'react-native': '0.74.0', 'expo-secure-store': '13.0.0' } }),
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'components', 'ActionButton.ios.tsx'),
      `import { Pressable, Text } from 'react-native'\nexport function ActionButton({ onPress }: { onPress: () => void }) {\n  return <Pressable accessibilityLabel="Pay Now" onPress={onPress}><Text>Pay</Text></Pressable>\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'src', 'screens', 'OrdersScreen.tsx'),
      `import { View, NativeModules } from 'react-native'\nimport * as SecureStore from 'expo-secure-store'\nimport { ActionButton } from '../components/ActionButton'\nexport function OrdersScreen() {\n  async function submitOrder() {\n    await SecureStore.getItemAsync('token')\n    NativeModules.PrinterModule.printReceipt()\n    await fetch('/api/orders', { method: 'POST' })\n  }\n  return <View><Stack.Screen name="Orders" component={OrdersScreen} /><ActionButton onPress={submitOrder} /></View>\n}\n`,
    )
    fs.writeFileSync(
      path.join(tmpDir, 'app', 'api', 'orders', 'route.ts'),
      `export async function POST() { return Response.json({ ok: true }) }\n`,
    )

    const manifest = scanManifests(tmpDir)
    expect(manifest.project.languages).toContain('react-native')

    const feAdapter = new FrontendAdapter()
    const directRes = await feAdapter.extract(
      { filePath: 'src/screens/OrdersScreen.tsx', extension: '.tsx' },
      { projectRoot: tmpDir },
    )
    const compNode = directRes.nodes.find((n) => n.kind === 'component') as any
    expect(compNode?.framework).toBe('react-native')

    await cmdInit({ yes: true, 'no-llm': true })
    await cmdScan({ 'no-llm': true })

    const store = new JsonlStore(tmpDir)
    expect(
      store.getEdges('imports').some(
        (e) => e.from === 'file:src/screens/OrdersScreen.tsx' && e.to === 'file:src/components/ActionButton.ios.tsx',
      ),
    ).toBe(true)
    expect(
      store.getEdges('invokes').some(
        (e) => e.from === 'component:src/screens/OrdersScreen.tsx#OrdersScreen' && e.to === 'route:POST:/api/orders' && e.resolved === true,
      ),
    ).toBe(true)
    expect(store.getEdges('calls').some((e) => e.to === 'symbol:PrinterModule')).toBe(true)

    const db = new DB(path.join(tmpDir, '.esc', 'database.sqlite'))
    try {
      expect(db.getAuthSignals().some((a) => a.name === 'ExpoSecureStore')).toBe(true)
      const nodes3D = db.getNodes3D()
      expect(nodes3D.find((n) => n.id === 'file:src/screens/OrdersScreen.tsx')?.z).toBe(0)
    } finally {
      db.close()
    }
  })
})
