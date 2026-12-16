// `edit`: change a drawing and write it to a new file. The operations are
// checked in full first; the new file is written beside --out under a
// private name, read again and compared with the source, and only then
// linked into place. An existing file is never replaced.

import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import type { CommandInput } from '../cli/table.ts';
import { plan, readTraced, verify } from '../edit/apply.ts';
import { editCheck } from '../edit/check.ts';
import { type Area, invalid, readAreas, readOps } from '../edit/ops.ts';
import { boundsOf } from '../edit/select.ts';
import { AxiError, usage } from '../errors.ts';
import { recordOutput } from '../output/views.ts';
import { rewrite } from '../pdf/write.ts';
import {
  deadlineOf,
  openPdf,
  positiveInt,
  readerError,
  resolvePath,
  save,
  str,
} from './common.ts';

/** The Comis limit for a file sent back to the owner. */
export const SEND_LIMIT = 20_000_000;

/**
 * An area wholly off the sheet would always read as clear. It is in other
 * units, or from another sheet.
 */
function onSheet(
  areas: readonly Area[],
  sheet: { width: number; height: number },
): void {
  areas.forEach((area, i) => {
    const [x0, y0, x1, y1] = boundsOf(area.region);
    if (x1 <= 0 || y1 <= 0 || x0 >= sheet.width || y0 >= sheet.height)
      throw invalid(
        `areas[${i}].region`,
        `lies wholly off the sheet, which is ${Math.round(sheet.width)} by ${Math.round(sheet.height)} points from the top-left corner.`,
      );
  });
}

export function edit(input: CommandInput): string {
  const file = input.positionals[0];
  if (!file) throw usage('Missing <file.pdf>.');
  const opsPath = str(input.values, 'ops');
  if (!opsPath)
    throw usage('--ops <file.json> is required: the operations to apply.');
  const outArg = str(input.values, 'out');
  if (!outArg)
    throw usage('--out <new.pdf> is required: edits always go to a new file.');
  if (!/\.pdf$/i.test(outArg)) throw usage('--out must end in .pdf.');
  const out = resolvePath(input.io, outArg);
  const preview = input.values.preview === true;
  const expected = str(input.values, 'expect-sha256');
  if (expected !== undefined && (preview || !/^[a-f0-9]{64}$/.test(expected)))
    throw usage(
      'Use --expect-sha256 with a previous preview digest on the write step.',
    );
  const report = str(input.values, 'save');
  if (report !== undefined) {
    const path = resolvePath(input.io, report);
    if (path === out || existsSync(path))
      throw new AxiError(
        'exists',
        'Choose a new --save report separate from the source and output.',
      );
  }

  const areasPath = str(input.values, 'keep-out');
  if (areasPath && input.values.check !== true && !preview && !expected)
    throw usage('--keep-out adds to what --check reports: pass --check too.');
  const keep = areasPath
    ? readAreas(resolvePath(input.io, areasPath))
    : undefined;
  if (existsSync(out))
    throw new AxiError(
      'exists',
      'A file is already at the --out path. drawing-axi never replaces a file; name a new one.',
    );
  if (!existsSync(dirname(out)))
    throw new AxiError('not_found', 'The folder for --out does not exist.');
  const opened = openPdf(input.io, file);
  if (opened.path === out)
    throw usage('--out must be a new file, not the drawing itself.');
  const pageNo = positiveInt(input.values, 'page', 1, 100_000);
  const { doc } = opened;
  const source_sha256 = createHash('sha256').update(doc.buf).digest('hex');
  const { ops, bound } = readOps(
    resolvePath(input.io, opsPath),
    source_sha256,
    pageNo,
  );
  let written: Uint8Array;
  if ((preview || expected) && !bound)
    throw invalid(
      'file',
      'preview and verified delivery require source_sha256 and page from info --full.',
    );
  let result: ReturnType<typeof plan>;
  let checked: ReturnType<typeof verify>;
  let check: ReturnType<typeof editCheck> | undefined;
  try {
    const pages = doc.pages();
    if (pageNo > pages.length)
      throw new AxiError(
        'no_page',
        `The PDF has ${pages.length} page${pages.length === 1 ? '' : 's'}; there is no page ${pageNo}.`,
        { pages: pages.length },
      );
    const page = pages[pageNo - 1];
    if (!page)
      throw new AxiError('damaged', 'The PDF has no pages that can be read.');
    const deadline = deadlineOf(input.io);
    const now = () => input.io.now().getTime();
    const traced = readTraced(doc, pageNo - 1, {
      ...(deadline === undefined ? {} : { deadline }),
      now,
    });
    if (keep) onSheet(keep.areas, traced.sheet);
    result = plan(doc, page, traced, ops);
    written = rewrite(doc, result.changes).bytes;
    checked = verify(traced, written, pageNo - 1, result, pages.length);
    if (input.values.check === true || preview || expected)
      check = editCheck(
        traced.sheet,
        checked.sheet,
        ops,
        keep && { ...keep, paths: result.paths },
      );
  } catch (error) {
    throw readerError(error);
  }
  const sha256 = createHash('sha256').update(written).digest('hex');
  if (expected && sha256 !== expected)
    throw new AxiError(
      'not_editable',
      'The output differs from the reviewed preview. Check the operations and preview again.',
    );
  if (!preview) {
    const dir = mkdtempSync(join(dirname(out), '.drawing-axi-'));
    try {
      const tmp = join(dir, 'out.pdf');
      writeFileSync(tmp, written, { mode: 0o644 });
      try {
        linkSync(tmp, out);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST')
          throw new AxiError(
            'exists',
            'The --out file appeared while writing. drawing-axi never replaces a file; name a new one.',
          );
        throw new AxiError(
          'not_found',
          `The --out file cannot be written (${(error as NodeJS.ErrnoException).code ?? 'unknown error'}).`,
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const name = out.split(/[\\/]/).at(-1) ?? outArg;
  const warnings: string[] = [];
  if (written.length > SEND_LIMIT)
    warnings.push(
      `the file is ${written.length} bytes, over the ${SEND_LIMIT}-byte limit for sending it back`,
    );
  const record: Record<string, unknown> = {
    ...(preview
      ? { preview: 'verified in memory, no PDF written', proposed: name }
      : { written: name }),
    source: opened.name,
    ...(bound ? { source_sha256 } : {}),
    page: pageNo,
    bytes: written.length,
    sha256,
    operations: ops.length,
    changes: result.done.map((d) => ({
      op: d.op + 1,
      kind: d.kind,
      did: d.did,
    })),
    checked: `read again and compared with the source: ${checked.strokes} strokes, ${checked.fills} fills and ${checked.labels} labels no operation names are unchanged; every change was found where it was asked; ${checked.comments} comments left`,
    warnings,
  };
  if (check) record.check = check;
  const saved = save(input.io, report, record, true);
  if (saved) record.saved = saved;
  if (preview)
    return recordOutput(record, true, 'drawing-axi edit', [
      `Run \`drawing-axi edit <file.pdf> --ops <ops.json> --out <new.pdf> --expect-sha256 ${sha256}\` with the same page and operations after checking these changes`,
    ]);
  return recordOutput(record, true, 'drawing-axi edit', [
    `Run \`drawing-axi edit <file.pdf> --ops <ops.json> --out <new.pdf> --check --save <check.json>\` to read what changed without a picture`,
    `Run \`drawing-axi render ${name} --region <x0,y0,x1,y1> --labels --out <check.png>\` to look at a change`,
    `Run \`drawing-axi labels ${name} --each --region <x0,y0,x1,y1>\` to read the labels there`,
  ]);
}
