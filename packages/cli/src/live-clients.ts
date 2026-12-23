import type { KeyRole } from './commands/key'

/** Frames from a browser are small control messages; anything larger is not a client of ours. */
const MAX_INCOMING_BYTES = 64 * 1024
/** A client this far behind is no longer reading. */
const MAX_UNSENT_BYTES = 1024 * 1024
const MAX_CONNECTIONS = 500
const MAX_CONNECTIONS_PER_ADDRESS = 50

const OP_TEXT = 0x1
const OP_CLOSE = 0x8
const OP_PING = 0x9
const OP_PONG = 0xa

export interface LiveClient {
  ip: string
  role?: KeyRole
  keyId?: string
  /** Bytes accepted but not yet sent. */
  unsent: () => number
  send: (event: string, data: Record<string, unknown>, ts: string) => void
  /** Called on every heartbeat. Returns false when the other side is gone. */
  heartbeat: () => boolean
  close: () => void
}

/** Everyone listening for live updates, over either connection type. */
export class LiveClients {
  private readonly clients = new Set<LiveClient>()

  hasRoomFor(ip: string): boolean {
    if (this.clients.size >= MAX_CONNECTIONS) return false
    let fromAddress = 0
    for (const client of this.clients) if (client.ip === ip) fromAddress++
    return fromAddress < MAX_CONNECTIONS_PER_ADDRESS
  }

  add(client: LiveClient): void {
    this.clients.add(client)
  }

  /** Forgets a client whose connection has ended. */
  delete(client: LiveClient): void {
    this.clients.delete(client)
  }

  private drop(client: LiveClient): void {
    this.clients.delete(client)
    client.close()
  }

  /**
   * Sends an event to every client. Pass ownerKeyId for events about a key or its plan: only
   * administrators and that key's own clients receive those.
   */
  broadcast(event: string, data: Record<string, unknown>, ownerKeyId?: string): void {
    const ts = new Date().toISOString()
    for (const client of [...this.clients]) {
      if (ownerKeyId && client.role !== 'admin' && client.keyId !== ownerKeyId) continue
      if (client.unsent() > MAX_UNSENT_BYTES) this.drop(client)
      else client.send(event, data, ts)
    }
  }

  heartbeat(): void {
    for (const client of [...this.clients]) {
      if (client.unsent() > MAX_UNSENT_BYTES || !client.heartbeat()) this.drop(client)
    }
  }

  closeAll(): void {
    for (const client of [...this.clients]) this.drop(client)
  }
}

export function encodeFrame(payload: string | Buffer, opcode = OP_TEXT): Buffer {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf-8')
  let header: Buffer
  if (body.length < 126) {
    header = Buffer.from([0x80 | opcode, body.length])
  } else if (body.length < 65536) {
    header = Buffer.alloc(4)
    header[1] = 126
    header.writeUInt16BE(body.length, 2)
  } else {
    header = Buffer.alloc(10)
    header[1] = 127
    header.writeBigUInt64BE(BigInt(body.length), 2)
  }
  header[0] = 0x80 | opcode
  return Buffer.concat([header, body])
}

export const pingFrame = (): Buffer => encodeFrame('', OP_PING)

/**
 * Reads what a browser sends: answers pings, confirms a close, and notes that it is still there.
 * Text is ignored, because clients only listen. Returns false when the connection should end.
 */
export function createFrameReader(write: (frame: Buffer) => void, onAlive: () => void) {
  let pending: Buffer = Buffer.alloc(0)
  return (chunk: Buffer): boolean => {
    pending = pending.length > 0 ? Buffer.concat([pending, chunk]) : chunk
    while (pending.length >= 2) {
      const opcode = pending[0] & 0x0f
      let length = pending[1] & 0x7f
      let offset = 2
      if (length === 126) {
        if (pending.length < 4) return true
        length = pending.readUInt16BE(2)
        offset = 4
      }
      // Browsers must mask every frame, and control frames are at most 125 bytes
      const masked = (pending[1] & 0x80) !== 0
      if (!masked || length === 127 || length > MAX_INCOMING_BYTES || (opcode >= OP_CLOSE && length > 125)) {
        write(encodeFrame(Buffer.from([0x03, 0xea]), OP_CLOSE)) // 1002: protocol error
        return false
      }
      if (pending.length < offset + 4 + length) return true
      const mask = pending.subarray(offset, offset + 4)
      const payload = Buffer.from(pending.subarray(offset + 4, offset + 4 + length))
      for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4]
      pending = pending.subarray(offset + 4 + length)

      onAlive()
      if (opcode === OP_PING) write(encodeFrame(payload, OP_PONG))
      if (opcode === OP_CLOSE) {
        write(encodeFrame(payload.subarray(0, 2), OP_CLOSE))
        return false
      }
    }
    return true
  }
}
