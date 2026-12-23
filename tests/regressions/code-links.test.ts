import * as fs from 'fs'
import * as path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isMapCurrent, JsonlStore } from '@esc/dictionary'
import { parseJvmFile } from '../../packages/dictionary/src/parse/jvm'
import { cmdSync } from '../../packages/cli/src/commands/sync'
import { cmdUpdate } from '../../packages/cli/src/commands/update'
import { cleanup, makeTempProject } from '../helpers'

let root: string
beforeEach(() => {
  root = makeTempProject()
  vi.spyOn(process, 'cwd').mockReturnValue(root)
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  cleanup(root)
})

const write = (files: Record<string, string>) => {
  for (const [file, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), content)
  }
}
/** Every link between functions and classes, as `caller calls target`. */
const links = () =>
  new JsonlStore(root)
    .getEdges()
    .filter((edge) => edge.to.startsWith('symbol:') && (edge.kind === 'calls' || edge.kind === 'depends_on'))
    .map((edge) => `${edge.from.replace(/^symbol:/, '')} ${edge.kind === 'calls' ? 'calls' : 'uses'} ${edge.to.replace(/^symbol:/, '')}`)
    .sort()
const map = async (files: Record<string, string>) => {
  write(files)
  await cmdSync({ 'no-llm': true })
  return links()
}

describe('links between functions', () => {
  it('Python: follows types, inheritance, renamed imports and packages that pass names on', async () => {
    const found = await map({
      'shop/__init__.py': 'from .store import Store as OrderStore\n',
      'shop/base.py': 'class Base:\n    def close(self):\n        pass\n\n    def save(self):\n        pass\n',
      'shop/store.py': `from .base import Base


class Store(Base):
    def find(
        self,
        key: str,
    ) -> "Store":
        return self

    def save(self):
        super().save()
`,
      'app.py': `from shop import OrderStore
from shop.base import Base as Parent


def run(store: OrderStore):
    store.find("a").close()


def local(find):
    save = find
    save()
    find()


def check(item):
    if isinstance(item, Parent):
        item.save()
`,
    })
    expect(found).toEqual([
      'app.py#check calls shop/base.py#Base.save',
      'app.py#check uses shop/base.py#Base',
      'app.py#run calls shop/base.py#Base.close',
      'app.py#run calls shop/store.py#Store.find',
      'app.py#run uses shop/store.py#Store',
      'shop/store.py#Store uses shop/base.py#Base',
      'shop/store.py#Store.find uses shop/store.py#Store',
      'shop/store.py#Store.save calls shop/base.py#Base.save',
    ])
  })

  it('Go: tells methods with the same name apart, and follows packages, embedded types and results', async () => {
    const found = await map({
      'go.mod': 'module example.com/shop\n\ngo 1.22\n',
      'store/base.go': `package store

type Base struct{}

func (b *Base) Close() error { return nil }
`,
      'store/store.go': `package store

type Orders struct {
	Base
	users *Users
}

type Users struct{}

func New() (*Orders, error) { return &Orders{}, nil }

func (o *Orders) Find(id string) *Orders { return o }

func (u *Users) Find(id string) *Users { return u }

func (o *Orders) Owner() *Users { return o.users.Find("x") }
`,
      'main.go': `package main

import (
	"strings"

	db "example.com/shop/store"
)

type Finder interface {
	Find(id string) *db.Orders
}

func main() {
	orders, err := db.New()
	if err != nil {
		return
	}
	defer orders.Close()
	orders.Find("a").Owner()
	for _, each := range []*db.Users{} {
		each.Find(strings.ToUpper("b"))
	}
}

func search(f Finder) { f.Find("c") }

func shadow(main func()) { main() }
`,
    })
    expect(found).toEqual([
      'main.go#Finder uses store/store.go#Orders',
      'main.go#main calls store/base.go#Base.Close',
      'main.go#main calls store/store.go#New',
      'main.go#main calls store/store.go#Orders.Find',
      'main.go#main calls store/store.go#Orders.Owner',
      'main.go#main calls store/store.go#Users.Find',
      'main.go#main uses store/store.go#Users',
      'main.go#search calls main.go#Finder.Find',
      'main.go#search uses main.go#Finder',
      'store/store.go#New calls store/store.go#Orders',
      'store/store.go#Orders uses store/base.go#Base',
      'store/store.go#Orders uses store/store.go#Users',
      'store/store.go#Orders.Find uses store/store.go#Orders',
      'store/store.go#Orders.Owner calls store/store.go#Users.Find',
      'store/store.go#Orders.Owner uses store/store.go#Users',
      'store/store.go#Users.Find uses store/store.go#Users',
    ])
  })

  it('Java and Kotlin: follow fields, generics and each other', async () => {
    const found = await map({
      'src/main/java/com/shop/Repo.java': `package com.shop;
import java.util.List;
public interface Repo<T> {
  List<T> all();
}`,
      'src/main/java/com/shop/Order.java': `package com.shop;
public class Order {
  private String total;
  public String total() { return total; }
  public String getName() { return "a"; }
}`,
      'src/main/java/com/shop/Service.java': `package com.shop;
public class Service {
  private final Repo<Order> repo;
  Service(Repo<Order> repo) { this.repo = repo; }
  void print() {
    for (var order : repo.all()) { order.total(); }
  }
}`,
      'src/main/kotlin/com/shop/ui/Screen.kt': `package com.shop.ui

import com.shop.Order
import com.shop.Service as Backend

fun Order.label() = name

class Screen(private val service: Backend) {
    fun show(order: Order) {
        order.label()
        service.apply { print() }
    }
}`,
    })
    const inJava = found.filter((link) => link.startsWith('src/main/java')).map((link) => link.replace(/src\/main\/java\/com\/shop\//g, ''))
    expect(inJava).toContain('Service.java#Service.print calls Repo.java#Repo.all')
    expect(inJava).toContain('Service.java#Service.print calls Order.java#Order.total')
    const inKotlin = found.filter((link) => link.startsWith('src/main/kotlin')).map((link) => link.replace(/src\/main\/(java|kotlin)\/com\/shop\//g, ''))
    expect(inKotlin).toContain('ui/Screen.kt#Screen.show calls ui/Screen.kt#label')
    expect(inKotlin).toContain('ui/Screen.kt#Screen.show calls Service.java#Service.print')
    expect(inKotlin).toContain('ui/Screen.kt#label uses Order.java#Order.getName')
    expect(inKotlin).toContain('ui/Screen.kt#Screen uses Service.java#Service')
  })

  it('Dart: follows packages, exports, mixins and extensions', async () => {
    const found = await map({
      'pubspec.yaml': 'name: shop\n',
      'lib/shop.dart': "export 'src/store.dart' show Store;\n",
      'lib/src/store.dart': `mixin Closing { void shut() {} }
class Store with Closing {
  Store.open();
  Future<Store> reload() async => this;
}
class Hidden { void reload() {} }`,
      'lib/main.dart': `import 'package:shop/shop.dart' as shop;
extension on shop.Store { void clean() {} }
Future<void> main() async {
  final store = await shop.Store.open().reload();
  store..shut()..clean();
}`,
    })
    const inMain = found.filter((link) => link.startsWith('lib/main.dart#main'))
    expect(inMain).toContain('lib/main.dart#main calls lib/src/store.dart#Store.reload')
    expect(inMain).toContain('lib/main.dart#main calls lib/src/store.dart#Closing.shut')
    expect(inMain.join()).toContain('clean')
    expect(found.join()).not.toContain('Hidden.reload')
  })
})

describe('keeping links up to date', () => {
  const FILES = {
    'keys.py': 'def load_keys():\n    return 1\n',
    'app.py': 'from keys import load_keys\n\n\ndef start():\n    return load_keys()\n',
  }

  it('leaves no link to a function that was renamed or moved', async () => {
    expect(await map(FILES)).toEqual(['app.py#start calls keys.py#load_keys'])

    write({ 'keys.py': 'def read_keys():\n    return 1\n' })
    await cmdUpdate({ paths: ['keys.py'], 'no-llm': true })
    expect(links()).toEqual([])

    write({ 'safe.py': FILES['keys.py'], 'app.py': FILES['app.py'].replace('from keys', 'from safe') })
    await cmdUpdate({ paths: ['safe.py', 'app.py'], 'no-llm': true })
    expect(links()).toEqual(['app.py#start calls safe.py#load_keys'])
  })

  it('upgrades a project that was mapped before these links existed', async () => {
    const before = await map(FILES)
    fs.rmSync(path.join(root, '.esc/cache/code.json'))
    expect(isMapCurrent(root)).toBe(false)
    await cmdUpdate({ paths: [], 'no-llm': true })
    expect(isMapCurrent(root)).toBe(true)
    expect(links()).toEqual(before)
  })
})

describe('reading unusual code', () => {
  it('survives code that is cut off or not valid', async () => {
    await map({
      'a.py': 'def broken(\n  x = [1, (2\nclass',
      'b.go': 'package b\nfunc (x *',
      'C.java': 'class C { void go( { if (',
      'd.kt': 'class D { fun go() = when { "${',
      'e.dart': "class E { E() : x = {, go() => '${",
      'good.py': 'def one():\n    return two()\n\n\ndef two():\n    pass\n',
    })
    expect(links()).toEqual(['good.py#one calls good.py#two'])
  })

  it('reads a large Java method quickly', () => {
    const line = '    total = total + first + second + third + fourth + fifth + sixth + seventh + eighth\n'
    const started = performance.now()
    const { methods } = parseJvmFile(`class Big {\n  int sum(int total) {\n${line.repeat(400)}    ;\n  }\n}`, 'java')
    expect(methods.map((method) => method.name)).toEqual(['sum'])
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
