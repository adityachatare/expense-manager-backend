import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { STATUS_BY_CODE } from '../src/errors.js';

it('docs/API.md lists exactly the error codes of the API', () => {
  const doc = readFileSync('docs/API.md', 'utf8');
  const rows = [...doc.matchAll(/^\|\s*(\d{3})\s*\|\s*`([A-Z_]+)`/gm)];
  expect(Object.fromEntries(rows.map(([, status, code]) => [code, Number(status)]))).toEqual(
    STATUS_BY_CODE,
  );
});
