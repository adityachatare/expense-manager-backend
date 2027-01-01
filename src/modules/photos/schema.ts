import { z } from 'zod';

export const photoQuery = z.strictObject({ kind: z.enum(['bill', 'profile']) });
export type PhotoKind = z.output<typeof photoQuery>['kind'];

const startsWith = (bytes: Buffer, hex: string) =>
  bytes.subarray(0, hex.length / 2).equals(Buffer.from(hex, 'hex'));

/** Finds the real type from the first bytes of the file. */
export function detectType(bytes: Buffer): string | undefined {
  if (startsWith(bytes, 'ffd8ff')) return 'image/jpeg';
  if (startsWith(bytes, '89504e470d0a1a0a')) return 'image/png';
  const isWebp =
    bytes.subarray(0, 4).toString('latin1') === 'RIFF' &&
    bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  return isWebp ? 'image/webp' : undefined;
}
