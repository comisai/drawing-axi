import assert from 'node:assert/strict';
import { it } from 'node:test';
import { shortStyle } from '../../src/commands/kinds.ts';

it('captions a style without (no layer)@, and a combined row without its repeated layer', () => {
  assert.equal(
    shortStyle('HEADS@#0000ff w0.50 solid'),
    'HEADS@#0000ff w0.50 solid',
  );
  assert.equal(
    shortStyle('HEADS@#0000ff w0.50 solid + HEADS@#ff0000'),
    'HEADS@#0000ff w0.50 solid + #ff0000',
  );
  assert.equal(
    shortStyle('(no layer)@#666666 w0.70 solid + (no layer)@#999999'),
    '#666666 w0.70 solid + #999999',
  );
  // A part on another layer keeps its name.
  assert.equal(shortStyle('A@#111111 + B@#222222'), 'A@#111111 + B@#222222');
  assert.equal(shortStyle('SYMBOLS'), 'SYMBOLS');
});
