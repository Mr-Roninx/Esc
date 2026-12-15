import * as crypto from 'crypto'
import * as fs from 'fs'

export function contentHash(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex')
}

export function fileHash(filePath: string): string {
  if (!fs.existsSync(filePath)) {
    return ''
  }
  const content = fs.readFileSync(filePath, 'utf-8')
  return contentHash(content)
}

export function symbolHash(name: string, signature: string): string {
  return contentHash(name + '|' + signature)
}