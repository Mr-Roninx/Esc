import type { KeyRole } from './commands/key';

/** Route-level policy; MCP enforces per-tool RBAC after the protocol handshake. */
export function authorizeRoute(
  role: KeyRole | undefined,
  pathname: string,
  method: string,
): boolean {
  if (
    pathname === '/api/health' ||
    pathname === '/api/billing/plans' ||
    pathname === '/api/billing/webhook'
  )
    return true;
  if (
    pathname === '/api/keys' ||
    pathname.startsWith('/api/keys/') ||
    pathname.startsWith('/api/billing/')
  ) {
    return role === 'admin';
  }
  // Unprovisioned loopback mode retains local agent operations; never administration.
  if (role === undefined || role === 'admin' || role === 'operator')
    return true;
  if (pathname === '/api/mcp' || pathname === '/mcp') return true;
  return method === 'GET' || method === 'HEAD';
}
