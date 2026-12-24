import { JsonlStore, ViewRenderer, CORE_VIEWS, EXTENDED_VIEWS, ALL_VIEWS } from '@esc/dictionary'
import { requireProject } from '../config'
import { oneOf } from './options'

interface ViewOptions {
  level?: number
  format?: string
  target?: string
}

export function cmdView(kind: string, options: ViewOptions): void {
  const projectRoot = process.cwd()

  requireProject(projectRoot)

  if (!ALL_VIEWS.includes(kind as any)) {
    console.error(`Unknown view kind: ${kind}`)
    console.log(`Core views: ${CORE_VIEWS.join(', ')}`)
    console.log(`Extended views: ${EXTENDED_VIEWS.join(', ')}`)
    process.exit(1)
  }

  const store = new JsonlStore(projectRoot)
  const renderer = new ViewRenderer(store)

  const detailLevel = (options.level ?? 0) as 0 | 1 | 2
  const outputFormat = oneOf('format', options.format ?? 'mermaid', ['mermaid', 'json', 'html'])

  const result = renderer.render({
    store,
    viewKind: kind as any,
    detailLevel,
    outputFormat,
    target: options.target,
  })

  if (outputFormat === 'mermaid') {
    console.log(result.mermaid ?? '')
  } else if (outputFormat === 'json') {
    console.log(JSON.stringify(result.json, null, 2))
  } else {
    console.log(result.html ?? '')
  }
}
