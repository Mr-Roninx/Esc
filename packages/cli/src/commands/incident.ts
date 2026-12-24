import { JsonlStore, IncidentTracker } from '@esc/dictionary'
import { oneOf } from './options'

export interface IncidentOptions {
  severity?: 'critical' | 'high' | 'medium' | 'low'
  services?: string
  commit?: string
  status?: 'open' | 'mitigated' | 'resolved'
  summary?: string
  json?: boolean
}

export async function cmdIncident(
  subcommand: string = 'list',
  target?: string,
  options: IncidentOptions = {}
): Promise<void> {
  if (options.severity) oneOf('severity', options.severity, ['critical', 'high', 'medium', 'low'])
  if (options.status) oneOf('status', options.status, ['open', 'mitigated', 'resolved'])

  const root = process.cwd()
  const store = new JsonlStore(root)
  const tracker = new IncidentTracker(store, root)

  switch (subcommand) {
    case 'declare': {
      const title = target || 'Untitled Incident'
      const services = options.services ? options.services.split(',').map((s) => s.trim()) : []
      const inc = tracker.declareIncident({
        title,
        severity: options.severity,
        affectedServices: services,
        rootCauseCommit: options.commit,
      })
      if (options.json) {
        console.log(JSON.stringify(inc, null, 2))
      } else {
        console.log(`[INCIDENT DECLARED] ${inc.id} - ${inc.title} [Severity: ${inc.severity.toUpperCase()}]`)
      }
      break
    }
    case 'list': {
      const list = tracker.listIncidents(options.status)
      if (options.json) {
        console.log(JSON.stringify(list, null, 2))
        return
      }
      console.log(`=== Esc Incidents (${list.length}) ===`)
      if (list.length === 0) {
        console.log('No incidents found.')
        return
      }
      for (const inc of list) {
        const badge = `[${inc.severity.toUpperCase()}]`
        console.log(`${badge} [${inc.status.toUpperCase()}] ${inc.id}: ${inc.title}`)
        if (inc.affectedServices && inc.affectedServices.length > 0) {
          console.log(`       Affected Services: ${inc.affectedServices.join(', ')}`)
        }
        if (inc.rootCauseCommit) {
          console.log(`       Root Cause Commit: ${inc.rootCauseCommit}`)
        }
      }
      break
    }
    case 'mitigate': {
      if (!target) {
        console.error('Incident ID required')
        process.exit(1)
      }
      const inc = tracker.mitigateIncident(target, options.summary)
      if (!inc) {
        console.error(`Incident ${target} not found`)
        process.exit(1)
      }
      console.log(`[MITIGATED] Incident ${target} marked as mitigated.`)
      break
    }
    case 'resolve': {
      if (!target) {
        console.error('Incident ID required')
        process.exit(1)
      }
      const inc = tracker.resolveIncident(target, options.summary)
      if (!inc) {
        console.error(`Incident ${target} not found`)
        process.exit(1)
      }
      console.log(`[RESOLVED] Incident ${target} marked as resolved.`)
      break
    }
    default:
      oneOf('incident command', subcommand, ['declare', 'list', 'mitigate', 'resolve'])
  }
}
