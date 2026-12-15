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

export function verifyStripeWebhook(
  raw: string,
  signature: string,
  secret: string,
  now = Date.now(),
): boolean {
  const parts = signature.split(',').map((part) => part.trim().split('='));
  const timestamps = parts.filter(([key]) => key === 't');
  if (timestamps.length !== 1 || !/^\d+$/.test(timestamps[0][1] ?? ''))
    return false;
  const timestamp = timestamps[0][1];
  if (
    !Number.isSafeInteger(Number(timestamp)) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300
  )
    return false;
  return parts.some(
    ([key, value]) =>
      key === 'v1' && matchesHmac(`${timestamp}.${raw}`, value ?? '', secret),
  );
}
