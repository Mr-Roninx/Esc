import { createHmac, timingSafeEqual } from 'crypto';

export function matchesHmac(
  raw: string,
  signature: string,
  secret: string,
): boolean {
  if (!secret || !/^[a-fA-F0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}
