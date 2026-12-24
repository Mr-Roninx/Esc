/**
 * Builds the public website together with the program customers install from it (/esc.tgz).
 * ESC_ACCOUNT_URL is the website's own address: the program checks plans there.
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'

const address = process.env.ESC_ACCOUNT_URL?.trim()
if (!address) throw new Error('Set ESC_ACCOUNT_URL to the public address of the website.')
const { origin, protocol } = new URL(address)
if (protocol !== 'https:') throw new Error('ESC_ACCOUNT_URL must start with https://')
if (!process.env.npm_execpath) throw new Error('Run this with: npm run build:site')

const env = { ...process.env, ESC_ACCOUNT_URL: origin, VITE_INSTALL_URL: `${origin}/esc.tgz` }
const npm = (...args) =>
  execFileSync(process.execPath, [process.env.npm_execpath, ...args], { env, stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8' })

process.stdout.write(npm('run', 'build'))
const site = path.resolve('packages/ui/dist')
const [{ filename }] = JSON.parse(npm('pack', '--json', '--ignore-scripts', '--workspace=esc-engine', `--pack-destination=${site}`))
fs.renameSync(path.join(site, filename), path.join(site, 'esc.tgz'))
console.log(`Program for customers: ${origin}/esc.tgz`)

for (const name of ['VITE_BUSINESS_NAME', 'VITE_SUPPORT_EMAIL']) {
  if (!process.env[name]?.trim()) console.warn(`Warning: ${name} is not set, so the contact page is incomplete.`)
}
