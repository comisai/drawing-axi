// A repeatable A1 drawing for timing, with one door gap per room side.
import { buildPdf, Content } from './pdf.ts';
export function roomPlan(
  rows: number,
  cols: number,
  runs = 400,
  room = 3.6,
): Buffer {
  const W = 2384; // A1 landscape, points
  const H = 1684;
  const M = ((72 / 25.4) * 1000) / 100; // points per metre at 1:100
  const OX = 120;
  const OY = 160;

  const X = (m: number) => OX + m * M;
  const Y = (m: number) => OY + m * M;
  const c = new Content();
  c.layer('A-WALL').pen(0x666666, 0.7);
  const wm = cols * room;
  const hm = rows * room;
  c.polyline([
    [X(0), Y(0)],
    [X(wm), Y(0)],
    [X(wm), Y(hm)],
    [X(0), Y(hm)],
    [X(0), Y(0)],
  ]);
  for (let r = 1; r < rows; r++)
    for (let k = 0; k < cols; k++) {
      // One door gap per room side.
      c.line(X(k * room), Y(r * room), X(k * room + 1.0), Y(r * room));
      c.line(X(k * room + 1.9), Y(r * room), X((k + 1) * room), Y(r * room));
    }
  for (let k = 1; k < cols; k++) c.line(X(k * room), Y(0), X(k * room), Y(hm));
  c.end();
  c.layer('A-TEXT').grey(0, 0.2);
  const names = ['STORE', 'OFFICE', 'PLANT', 'LOBBY', 'ARCHIVE', 'WORKSHOP'];
  for (let r = 0; r < rows; r++)
    for (let k = 0; k < cols; k++)
      c.text(
        `${names[(r * cols + k) % names.length]} ${String.fromCharCode(65 + (r % 26))}${k + 1}`,
        X(k * room + 1.2),
        Y(r * room + 2.6),
        9,
      );
  c.end();
  const colours = [0xff00ff, 0x00a0ff, 0x00c000];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  for (let p = 0; p < runs; p++) {
    c.layer(`P-PIPE-${p % colours.length}`).pen(
      colours[p % colours.length] as number,
      1.0,
    );
    const x = rnd() * (wm - 6) + 1;
    const y = rnd() * (hm - 2) + 1;
    c.polyline([
      [X(x), Y(y)],
      [X(x + 2 + rnd() * 3), Y(y)],
      [X(x + 2 + rnd() * 3), Y(y + 1 + rnd())],
    ]);
    c.end();
    if (p % 4 === 0)
      c.layer('P-TEXT')
        .grey(0, 0.2)
        .text('Ø110', X(x + 0.5), Y(y - 0.3), 6)
        .end();
  }
  const lx = OX;
  const ly = Y(hm) + 60;
  c.layer('LEGEND').grey(0, 0.5);
  c.text('LEGEND', lx, ly, 12);
  ['PIPE SYSTEM ONE', 'PIPE SYSTEM TWO', 'PIPE SYSTEM THREE'].forEach(
    (t, i) => {
      c.pen(colours[i] as number, 1.0).line(
        lx,
        ly + 40 + i * 30,
        lx + 60,
        ly + 40 + i * 30,
      );
      c.text(t, lx + 80, ly + 43 + i * 30, 9);
    },
  );
  c.text('SCALE 1:100', lx + 600, ly, 12);
  c.end();
  return buildPdf([{ width: W, height: H, content: c }], { compress: true });
}
