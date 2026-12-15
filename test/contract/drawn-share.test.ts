import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { body, rowsOf, runBinary, tempDir } from '../helpers.ts';

// Two drawings of a 4.5 m run and a separate 9 m route. The box
// removes half of one system but only a quarter of the drawn length.
function sheet(size: boolean) {
  const c = new Content();
  const m = 720 / 25.4;
  for (const y of [120, 360]) {
    c.layer('Routes')
      .pen(0x0033bb)
      .line(100, y, 100 + 4.5 * m, y)
      .end();
    c.grey(0).text(size ? 'Ø50' : 'R-17', 150, y - 1, 7);
  }
  c.layer('Other')
    .pen(0x008833)
    .line(100, 240, 100 + 9 * m, 240)
    .end();
  c.grey(0).text('SCALE 1:100', 500, 650);
  return buildPdf([{ width: 800, height: 720, content: c }]);
}

for (const size of [false, true])
  it(`uses the drawn share for a repeated ${size ? 'size' : 'ID'}`, async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'two.pdf'), sheet(size));
    const args = [
      'summary',
      'two.pdf',
      '--system',
      'R=Routes',
      '--system',
      'Other=Other',
      '--exclude',
      '90,350,240,370',
    ];
    const kept = await runBinary(args, dir);
    assert.equal(kept.code, 0, kept.stdout);
    assert.equal(
      rowsOf(body(kept.stdout), 'systems').find((r) => r.system === 'R')
        ?.length_m,
      4.5,
    );
    const low = await runBinary([...args, '--cut-share', '25'], dir);
    assert.equal(low.code, 2, low.stdout);
    assert.match(low.stdout, /25% of the drawn length \(4.5 of 18 m\)/);
    const duplicate = await runBinary(
      [...args, '--exclude', '90,350,240,370', '--cut-share', '26'],
      dir,
    );
    assert.equal(duplicate.code, 0, duplicate.stdout);
    const whole = await runBinary(
      [...args, '--exclude', '90,110,240,130'],
      dir,
    );
    assert.equal(whole.code, 2, whole.stdout);
    assert.match(whole.stdout, /all of R/);
  });
