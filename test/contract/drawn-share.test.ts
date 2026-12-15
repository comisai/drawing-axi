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

it('refuses exactly half despite fractional run lengths', async () => {
  const dir = tempDir();
  const c = new Content();
  const args = [
    'summary',
    'ten.pdf',
    '--system',
    'R=Routes',
    '--system',
    'Other=Other',
  ];
  for (let i = 0; i < 10; i++) {
    const y = 100 + i * 50;
    c.layer(i < 6 ? 'Routes' : 'Other')
      .pen(i < 6 ? 0x0033bb : 0x008833)
      .line(100, y, 100 + (1.4 * 720) / 25.4, y)
      .end();
    if (i < 6) c.grey(0).text(`R-${i + 1}`, 110, y - 1, 7);
    if (i < 5) args.push('--exclude', `90,${y - 5},150,${y + 5}`);
  }
  c.grey(0).text('SCALE 1:100', 500, 650);
  writeFileSync(
    join(dir, 'ten.pdf'),
    buildPdf([{ width: 800, height: 720, content: c }]),
  );
  const r = await runBinary(args, dir);
  assert.equal(r.code, 2, r.stdout);
  assert.match(r.stdout, /50% of the drawn length \(7 of 14 m\)/);
});

for (const width of [false, true])
  it(`counts a wholly excluded unassigned ${width ? 'width' : 'colour'} once`, async () => {
    const dir = tempDir();
    const c = new Content();
    const m = 720 / 25.4;
    c.layer('Routes')
      .pen(0x0033bb)
      .line(100, 100, 100 + 2 * m, 100)
      .line(100, 200, 100 + 8 * m, 200)
      .end();
    c.layer(width ? 'Routes' : 'Extra')
      .pen(width ? 0x0033bb : 0x008833, 2)
      .line(100, 300, 100 + (width ? 10 : 12) * m, 300)
      .end();
    c.grey(0).text('R-7', 120, 99, 7).text('SCALE 1:100', 500, 650);
    writeFileSync(
      join(dir, 'plan.pdf'),
      buildPdf([{ width: 800, height: 720, content: c }]),
    );
    const r = await runBinary(
      [
        'summary',
        'plan.pdf',
        '--system',
        width ? 'R=Routes@#0033bb w1.00 solid' : 'R=Routes',
        '--exclude',
        '90,90,180,110',
        '--exclude',
        '90,290,460,310',
      ],
      dir,
    );
    assert.equal(r.code, 2, r.stdout);
    if (width) assert.match(r.stdout, /60% of the drawn length \(12 of 20 m\)/);
    else assert.match(r.stdout, /64% of the drawn length \(14 of 22 m\)/);
  });

it('refuses a half cut between 20% and 70% of a run', async () => {
  const dir = tempDir();
  const c = new Content();
  for (const y of [100, 200, 300]) {
    c.layer('Routes')
      .pen(0x0033bb)
      .line(100, y, y === 100 ? 400 : 160, y)
      .end();
    c.grey(0).text(`R-${y}`, 110, y - 1, 7);
  }
  c.grey(0).text('SCALE 1:100', 500, 650);
  writeFileSync(
    join(dir, 'partial.pdf'),
    buildPdf([{ width: 800, height: 720, content: c }]),
  );
  const r = await runBinary(
    [
      'summary',
      'partial.pdf',
      '--system',
      'R=Routes',
      '--exclude',
      '160,90,310,110',
      '--exclude',
      '90,190,170,210',
    ],
    dir,
  );
  assert.equal(r.code, 2, r.stdout);
  assert.match(r.stdout, /50% of the drawn length/);
});

it('does not mistake an unassigned colour for a system of the same name', async () => {
  const dir = tempDir();
  const c = new Content();
  const m = 720 / 25.4;
  c.layer('Routes')
    .pen(0x0033bb)
    .line(100, 100, 100 + 4 * m, 100)
    .end();
  c.layer('Extra')
    .pen(0x008833)
    .line(100, 300, 100 + 6 * m, 300)
    .end();
  c.grey(0).text('Ø50', 120, 99, 7).text('SCALE 1:100', 500, 650);
  writeFileSync(
    join(dir, 'separate.pdf'),
    buildPdf([{ width: 800, height: 720, content: c }]),
  );
  const r = await runBinary(
    [
      'summary',
      'separate.pdf',
      '--system',
      'Extra@#008833=Routes',
      '--exclude',
      '90,290,280,310',
    ],
    dir,
  );
  assert.equal(r.code, 0, r.stdout);
});
