/**
 * 3D Cross-Plane Terminal Visualizer
 * Formats layered architectural diagrams across Z=0, Z=1, Z=2 planes with ASCII/Unicode.
 */

import { c, box } from './terminal'

export interface CrossPlaneData {
  rootSymbol: string
  rootFile?: string
  z0Ui: string[]
  z1Api: string[]
  z2Data: string[]
  depth?: number
  totalEntities?: number
}

export function renderCrossPlaneDiagram(data: CrossPlaneData): string {
  const termWidth = Math.min(process.stdout.columns || 80, 100)
  const innerWidth = termWidth - 4

  const formatList = (items: string[], maxShow: number = 6): string => {
    if (items.length === 0) {
      return `  ${c.dim('(no cross-plane dependencies in this layer)')}`
    }
    const shown = items.slice(0, maxShow).map((it) => `  ${c.cyan('•')} ${it}`)
    if (items.length > maxShow) {
      shown.push(`  ${c.dim(`...and ${items.length - maxShow} more entities`)}`)
    }
    return shown.join('\n')
  }

  // Z=0 UI Plane
  const uiContent = [
    `${c.bold(c.brightCyan('UI / Presentation Layer'))} ${c.dim(`(${data.z0Ui.length} entities)`)}`,
    formatList(data.z0Ui),
  ].join('\n')

  const uiBox = box(uiContent, {
    title: 'Z = 0 : FRONTEND / UI',
    width: innerWidth,
    borderColor: '\x1b[36m', // Cyan
  })

  // Connector 1
  const conn1 = [
    `          ${c.dim('│')}`,
    `          ${c.dim('│')} ${c.yellow('▼ [HTTP / WebSocket / Events]')}`,
    `          ${c.dim('│')}`,
  ].join('\n')

  // Z=1 API / Domain Plane
  const apiContent = [
    `${c.bold(c.yellow('API, Services & Domain Models'))} ${c.dim(`(${data.z1Api.length} entities)`)}`,
    formatList(data.z1Api),
  ].join('\n')

  const apiBox = box(apiContent, {
    title: 'Z = 1 : DOMAIN & API ROUTES',
    width: innerWidth,
    borderColor: '\x1b[33m', // Yellow
  })

  // Connector 2
  const conn2 = [
    `          ${c.dim('│')}`,
    `          ${c.dim('│')} ${c.green('▼ [Data Store / ORM / Ledgers]')}`,
    `          ${c.dim('│')}`,
  ].join('\n')

  // Z=2 Data Plane
  const dataContent = [
    `${c.bold(c.brightGreen('Database, Storage & Ledger Models'))} ${c.dim(`(${data.z2Data.length} entities)`)}`,
    formatList(data.z2Data),
  ].join('\n')

  const dataBox = box(dataContent, {
    title: 'Z = 2 : DATA & STORAGE PERSISTENCE',
    width: innerWidth,
    borderColor: '\x1b[32m', // Green
  })

  const header = [
    `${c.bold(c.white('Cross-Plane Semantic Blast Radius for:'))} ${c.brightCyan(data.rootSymbol)}${data.rootFile ? c.dim(` (${data.rootFile})`) : ''}`,
    `${c.dim(`Total Impacted Entities:`)} ${c.bold(String(data.totalEntities ?? (data.z0Ui.length + data.z1Api.length + data.z2Data.length)))} | ${c.dim('Traversal Depth:')} ${c.bold(String(data.depth ?? 3))}`,
  ].join('\n')

  return ['\n' + header, uiBox, conn1, apiBox, conn2, dataBox].join('\n')
}
