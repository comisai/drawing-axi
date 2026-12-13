// node scripts/gen-plan.ts <out.pdf> <rows> <cols> [runs=400] [room metres=3.6]
import { writeFileSync } from 'node:fs';
import { roomPlan } from '../test/fixtures/plan.ts';

const [out, rows = '10', cols = '12', runs = '400', room = '3.6'] =
  process.argv.slice(2);
if (!out) throw new Error('Give the output PDF path.');
writeFileSync(
  out,
  roomPlan(Number(rows), Number(cols), Number(runs), Number(room)),
);
