import { isIPv6 } from 'node:net';
import type { Request } from 'express';

/** The address used for rate limits. An IPv6 user owns a whole /64, so only that part counts. */
export function clientIp(req: Request): string {
  const ip = (req.ip ?? 'unknown').replace(/^::ffff:/, '');
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const zeros = Array<string>(Math.max(0, 8 - start.length - end.length)).fill('0');
  return [...start, ...zeros, ...end].slice(0, 4).join(':');
}
