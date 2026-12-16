// Frozen summary bytes predate sheet keys and direct sizes. Verify the new key and seal
// independently, then compare every original byte with its original seal.
import assert from 'node:assert/strict';
import { seal, sealedOk } from '../../src/commands/common.ts';
import { sheetKeyOf } from '../../src/drawing/cache.ts';

export function originalSummary(raw: string, pdf: Buffer): string {
  const saved = JSON.parse(raw);
  const page = Number.parseInt(String(saved.page), 10);
  assert.equal(saved.sheet_key, sheetKeyOf(pdf, page));
  assert.ok(sealedOk(saved));
  const { sheet_key: _key, sealed: _seal, ...original } = saved;
  for (const row of original.unassigned ?? []) {
    if (!Object.hasOwn(row, 'direct_size')) continue;
    assert.equal(typeof row.direct_size, 'string');
    assert.ok(row.direct_size && row.runs > 0 && row.direct_size !== 'unsized');
    assert.equal(row.label_runs.length, row.runs);
    delete row.direct_size;
  }
  return `${JSON.stringify(seal(original), null, 1)}\n`;
}
