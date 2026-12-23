import type { KeyRole } from './commands/key';

/** Route-level policy; MCP enforces per-tool RBAC after the protocol handshake. */
export function authorizeRoute(
  role: KeyRole | undefined,
  pathname: string,
  method: string,
  customer = false,
): boolean {
  if (
    pathname === '/api/health' ||
    pathname === '/api/billing/plans' ||
    pathname === '/api/billing/webhook'
  )
    return true;
  // A key may read its own plan and report its own usage
  if (pathname.startsWith('/api/account/')) return role !== undefined;
  // Anyone may be able to sign up, so an account's key never reaches the server's project
  if (customer) return false;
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
