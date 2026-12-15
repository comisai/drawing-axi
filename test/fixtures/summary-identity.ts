// Frozen summary bytes predate sheet keys. Verify the new key and seal
// independently, then compare every original byte with its original seal.
import assert from 'node:assert/strict';
import { seal, sealedOk } from '../../src/commands/common.ts';
import { sheetKeyOf } from '../../src/drawing/cache.ts';

export function originalSummary(raw: string, pdf: Buffer): string {
  const saved = JSON.parse(raw);
  if (!Array.isArray(saved.systems)) return raw;
  assert.equal(saved.sheet_key, sheetKeyOf(pdf, saved.page));
  assert.ok(sealedOk(saved));
  const { sheet_key: _key, sealed: _seal, ...original } = saved;
  return `${JSON.stringify(seal(original), null, 1)}\n`;
}
