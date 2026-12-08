// The title bill gives its own sheet when the owner's --sheet takes it: its
// own title and " (drawing)", or " (שרטוט)" in Hebrew, cut to the 31
// characters Excel keeps of a sheet title. Every title here is invented.

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ownAlternative } from '../../src/commands/bill.ts';

describe('ownAlternative', () => {
  it('adds the suffix of the language', () => {
    assert.equal(ownAlternative('Coverage', 'en'), 'Coverage (drawing)');
    assert.equal(ownAlternative('פערים והנחות', 'he'), 'פערים והנחות (שרטוט)');
  });

  it("cuts a long title to Excel's 31 characters", () => {
    const cut = ownAlternative('A sheet title of 25 chars', 'en');
    assert.equal(cut, 'A sheet title of 25 chars (draw');
    assert.equal(cut.length, 31);
    // A cut that ends in a space leaves it out.
    assert.equal(ownAlternative(`${'x'.repeat(30)} y`, 'en'), 'x'.repeat(30));
  });
});
