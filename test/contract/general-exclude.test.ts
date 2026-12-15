import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { accuracyCli } from '../accuracy-cli.ts';
import { knockoutSheet } from '../fixtures/knockout.ts';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { runBinary } from '../helpers.ts';

// The two sheets share a 9 m run. Each also has a separate 4.5 m run.
// Excluding the general-only copy leaves 9 + 4.5 m instead of 18 m.
function plan(general: boolean, ratio: number) {
  const c = new Content().grey(0.5, 0.4);
  for (let i = 0; i < 24; i++) {
    const x = 80 + i * 29,
      y = 87 + i * 23;
    c.line(x, 120, x, 420 - i * 3).line(110 + 2 * i, y, 740 - i * 4, y);
  }
  const m = 72000 / (25.4 * ratio);
  const y = general ? 480 : 330;
  c.layer('Route')
    .pen(0x0033bb)
    .line(140, 220, 140 + 9 * m, 220)
    .line(140, y, 140 + 4.5 * m, y)
    .end();
  c.grey(0).text(`SCALE 1:${ratio}`, 800, 690, 9);
  return buildPdf([{ width: 980, height: 750, content: c }]);
}
const box = '120,465,420,500';
for (const ratio of [50, 100])
  it(`uses the general summary exclusions at 1:${ratio}`, async () => {
    const { dir, run, read } = accuracyCli();
    for (const name of ['site', 'part']) {
      const general = name === 'site';
      writeFileSync(join(dir, `${name}.pdf`), plan(general, ratio));
      await run(
        'summary',
        `${name}.pdf`,
        '--system',
        'R=Route',
        ...(general ? ['--exclude', box] : []),
        '--save',
        `${name}.json`,
      );
    }
    const overlap = [
      'overlap',
      'site.pdf',
      'part.pdf',
      '--layer',
      'Route',
      '--save',
      'fit.json',
    ];
    await run(...overlap);
    assert.equal(read('fit.json').totals.net_m, 18);
    const bill = [
      'bill',
      'F=site.json',
      'F=part.json',
      '--overlap',
      'fit.json',
      '--xlsx',
      'out.xlsx',
    ];
    const stale = await runBinary(bill, dir);
    assert.equal(stale.code, 2, stale.stdout);
    assert.match(stale.stdout, /--general-summary/);
    await run(...overlap, '--general-summary', 'site.json');
    const fit = read('fit.json');
    assert.equal(fit.details[0].placed, true);
    assert.deepEqual(fit.totals, {
      general_m: 9,
      detail_m: 13.5,
      shared_m: 9,
      only_m: 4.5,
      net_m: 13.5,
    });
    assert.deepEqual(fit.general.excluded, read('site.json').excluded);
    const billed = await run(...bill);
    assert.equal(billed.set_total_m, 13.5);
    await run(...overlap, '--general-exclude', box);
    assert.deepEqual(read('fit.json').totals, fit.totals);
    const wrong = await runBinary(
      [...overlap, '--general-summary', 'part.json'],
      dir,
    );
    assert.equal(wrong.code, 2);
    await run(
      'summary',
      'site.pdf',
      '--system',
      'R=Route',
      '--save',
      'whole.json',
    );
    writeFileSync(join(dir, 'site.pdf'), plan(false, ratio));
    const staleWhole = await runBinary(
      [...overlap, '--general-summary', 'whole.json'],
      dir,
    );
    assert.equal(staleWhole.code, 2);
    await run(...overlap);
    assert.equal(
      (
        await runBinary(
          [
            'bill',
            'F=whole.json',
            'F=part.json',
            '--overlap',
            'fit.json',
            '--xlsx',
            'stale.xlsx',
          ],
          dir,
        )
      ).code,
      2,
    );
    const replaced = await runBinary(
      [...overlap, '--general-summary', 'site.json'],
      dir,
    );
    assert.equal(replaced.code, 2);
    writeFileSync(join(dir, 'site.pdf'), plan(true, ratio));
    const s = read('site.json');
    s.excluded = [];
    writeFileSync(join(dir, 'site.json'), JSON.stringify(s));
    const changed = await runBinary(
      [...overlap, '--general-summary', 'site.json'],
      dir,
    );
    assert.equal(changed.code, 2);
  });

it('reads a filled-only general summary with a page count', async () => {
  const { dir, run, read } = accuracyCli();
  writeFileSync(join(dir, 'fill.pdf'), knockoutSheet());
  writeFileSync(join(dir, 'detail.pdf'), plan(false, 100));
  await run('summary', 'fill.pdf', '--exclude', box, '--save', 'fill.json');
  await run(
    'summary',
    'detail.pdf',
    '--system',
    'R=Route',
    '--save',
    'detail.json',
  );
  await run(
    'overlap',
    'fill.pdf',
    'detail.pdf',
    '--general-summary',
    'fill.json',
    '--save',
    'fit.json',
  );
  assert.deepEqual(
    read('fit.json').general.excluded,
    read('fill.json').excluded,
  );
  await run(
    'bill',
    'F=fill.json',
    'F=detail.json',
    '--overlap',
    'fit.json',
    '--xlsx',
    'merged.xlsx',
  );
});
