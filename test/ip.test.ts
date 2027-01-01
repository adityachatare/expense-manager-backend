import type { Request } from 'express';
import { expect, it } from 'vitest';
import { clientIp } from '../src/middleware/ip.js';

it.each([
  ['203.0.113.7', '203.0.113.7'],
  ['::ffff:203.0.113.7', '203.0.113.7'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2'],
  ['2001:db8::1', '2001:db8:0:0'],
  ['::1', '0:0:0:0'],
])('%s counts as %s', (ip, expected) => {
  expect(clientIp({ ip } as Request)).toBe(expected);
});
