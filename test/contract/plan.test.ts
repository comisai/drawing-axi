import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import {
  compositeLegend,
  ENGLISH_SYSTEMS,
  HEBREW_SYSTEMS,
} from '../fixtures/font-encoding.ts';
import { turnPage } from '../fixtures/pdf.ts';
import { roomPlan } from '../fixtures/plan.ts';
import { originalSummary } from '../fixtures/summary-identity.ts';
import { runBinary, tempDir } from '../helpers.ts';

// 0.4.1 inputs with the current bill answer. Digests cover stdout, saved JSON
// and/or XLSX bytes, in flag order. Only the temporary folder varies.
const hashes = {
  rooms: {
    summary: 'e712fb3187aa95503d1807285f74ab73376cbf803bd7a2d7d4c46186fdc09653',
    area: 'f2f84c3894452a7c376f494c2a16ef99ecb4c912f70983c691496f96e0a24f59',
    symbols: 'dc30d24d3e6443dda285ce59add51bc3a50f3f7c4a649e6a61cabfddf71a0f68',
    bill: '36a592fa29cd3db72de6883d0f986290196420eb7cfb910ceab7d8b29fd4500d',
  },
  english: {
    summary: '14b1705765fe188301d473483a1056b355bd5f2adf685b00d056b14a21b2044d',
    area: 'c0ba87ab39a997d99659ec3c9f5c4b1a8539472781c5375abcd819a6b69e20c3',
    symbols: '385710c755f248100ec177d1a92f78d01dbe6588d2bdfe9202f96ca5cd080d21',
    bill: '45b295bf5b09a36769b991f1856a82a095283360f229dac99bca7f63855592a3',
  },
  hebrew: {
    summary: 'd1cdf259c2e263c1781f395044f6a1f37f1b941d6a7e8a067548167da192ed22',
    area: '94dae4820a7a0ea6e17c8d269583401dc5b8c924f432552a98e09034561c6540',
    symbols: '43e6696acc057ddf08a788c2eca6abc453e428b37f900791a03563a82cbc0e7a',
    bill: '117aa9f673069a70f9ec62d74443000dde2a6c2d1f3c1f62ae69dc1fa0e1936e',
  },
};
for (const [name, pdf] of [
  ['rooms', roomPlan(5, 6)],
  ['english', compositeLegend(ENGLISH_SYSTEMS, {})],
  ['hebrew', turnPage(compositeLegend(HEBREW_SYSTEMS, {}), 90)],
] as const) {
  it(`matches the takeoff bytes for ${name}`, async () => {
    const dir = tempDir();
    writeFileSync(join(dir, 'plan.pdf'), pdf);
    async function check(
      command: keyof typeof hashes.rooms,
      args: string[],
      files: string[],
    ) {
      const result = await runBinary([command, ...args, '--full'], dir);
      assert.equal(result.code, 0, result.stdout);
      assert.equal(result.stderr, '');
      const hash = createHash('sha256').update(
        result.stdout.replaceAll(dir, '<folder>'),
      );
      for (const file of files) {
        const bytes = readFileSync(join(dir, file));
        hash.update(
          file === 'summary.json'
            ? originalSummary(bytes.toString('utf8'), pdf)
            : bytes,
        );
      }
      assert.equal(hash.digest('hex'), hashes[name][command], command);
    }
    await check(
      'summary',
      [
        'plan.pdf',
        '--save',
        'summary.json',
        '--xlsx',
        'summary.xlsx',
        '--force',
      ],
      ['summary.json', 'summary.xlsx'],
    );
    const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
    if (name === 'rooms') assert.equal(summary.rooms.length, 30);
    else
      assert.deepEqual(
        summary.systems.map((r: { system: string }) => r.system),
        (name === 'english' ? ENGLISH_SYSTEMS : HEBREW_SYSTEMS).map(
          (r) => r.caption,
        ),
      );
    await check('area', ['plan.pdf', '--save', 'area.json'], ['area.json']);
    await check(
      'symbols',
      ['plan.pdf', '--by', 'style', '--save', 'symbols.json'],
      ['symbols.json'],
    );
    await check(
      'bill',
      ['L1=summary.json', '--xlsx', 'bill.xlsx', '--force'],
      ['bill.xlsx'],
    );
  });
}
