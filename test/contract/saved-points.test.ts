import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import { buildPdf, Content } from '../fixtures/pdf.ts';
import { runBinary, tempDir } from '../helpers.ts';

// A run between two marks, plotted either along the page or up it.
function sheet(ratio: number) {
  const pt = 72000 / (25.4 * ratio);
  const x = 70.25;
  const y = 80.375;
  const endX = ratio === 100 ? x + 10.4 * pt : x;
  const endY = ratio === 100 ? y : y + 10.4 * pt;
  const c = new Content();
  c.layer('Routes').pen(0x335577).line(x, y, endX, endY).end();
  c.layer('Marks').grey(0).square(x, y, 12).square(endX, endY, 12).end();
  return buildPdf([{ width: 800, height: 800, content: c }]);
}

for (const ratio of [100, 50]) {
  for (const command of ['symbols', 'runs']) {
    it(`${command} saves the 10.40 m span at 1:${ratio} to within 0.1 mm`, async () => {
      const dir = tempDir();
      writeFileSync(join(dir, 'span.pdf'), sheet(ratio));
      const result = await runBinary(
        [
          command,
          'span.pdf',
          '--layer',
          command === 'runs' ? 'Routes' : 'Marks',
          '--scale',
          `1:${ratio}`,
          '--save',
          'span.json',
        ],
        dir,
      );
      assert.equal(result.code, 0, result.stdout);
      const saved = JSON.parse(readFileSync(join(dir, 'span.json'), 'utf8'));
      const ends =
        command === 'runs'
          ? [saved.runs[0].from, saved.runs[0].to].map((s: string) =>
              s.split(',').map(Number),
            )
          : saved.places.map(({ x, y }: { x: number; y: number }) => [x, y]);
      assert.equal(ends.length, 2);
      const [[x0, y0], [x1, y1]] = ends;
      const metres = (Math.hypot(x1 - x0, y1 - y0) * 25.4 * ratio) / 72000;
      assert.ok(Math.abs(metres - 10.4) < 0.0001, String(metres));
    });
  }
}
