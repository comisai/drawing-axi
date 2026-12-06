// `labels`: the text on the sheet, grouped or one by one. `tags`: riser tags
// paired with their sizes.

import type { CommandInput } from '../cli/table.ts';
import type { LegendEntry } from '../drawing/legend.ts';
import { findLevelTags, isDepthLabel, pairsOf } from '../drawing/levels.ts';
import {
  colorHex,
  type Label,
  type LabelSource,
  type Sheet,
} from '../drawing/model.ts';
import { sizeLabels } from '../drawing/sizes.ts';
import {
  findRisers,
  findTags,
  frameRound,
  frameSamples,
  RISER_WORDS,
  samplesOf,
  sizeInFrame,
  type Tag,
  tagFrames,
} from '../drawing/tags.ts';
import { usage } from '../errors.ts';
import { countLine, listOutput, plural, type Row } from '../output/views.ts';
import {
  areaOf,
  inArea,
  legendOf,
  list,
  NO_LAYER,
  openSheet,
  positiveInt,
  save,
  seal,
  str,
  wholeSheet,
} from './common.ts';

const SOURCES: readonly LabelSource[] = ['shx', 'text', 'note'];
const REEXPORT = 'Ask for a PDF re-exported with selectable text.';

function fontStatus(sheet: Sheet): { text_status?: string } {
  const unreliable = sheet.labels.some((l) => l.unreliable);
  const readable = sheet.labels.some((l) => l.source === 'text');
  if (sheet.unreadableText && unreliable)
    return {
      text_status: `Some font text not readable in this PDF on the selected page, and text from a broken character map is unreliable. ${REEXPORT}`,
    };
  if (sheet.unreadableText)
    return {
      text_status: readable
        ? `Some font text not readable in this PDF on the selected page. ${REEXPORT}`
        : `Font text not readable in this PDF on the selected page. ${REEXPORT}`,
    };
  if (unreliable)
    return {
      text_status: `Font text from a broken character map is unreliable on the selected page. ${REEXPORT}`,
    };
  return {};
}

function matcher(
  pattern: string | undefined,
): ((text: string) => boolean) | null {
  if (pattern === undefined) return null;
  if (pattern.length > 200) throw usage('--match is at most 200 characters.');
  let re: RegExp;
  try {
    re = new RegExp(pattern, 'iu');
  } catch {
    throw usage(
      '--match is not a valid regular expression. Escape special characters such as ( ) [ ] . with a backslash.',
    );
  }
  return (text) => re.test(text);
}

/** The sources a plain listing reads: see pickLabels. */
function autoSources(labels: readonly Label[]): LabelSource[] {
  const counts = { shx: 0, text: 0, note: 0 };
  for (const l of labels) counts[l.source]++;
  return counts.shx + counts.note >= 20 ? ['shx', 'note'] : [...SOURCES];
}

/** The labels `legend` reads with no flags. */
function autoLabels(labels: readonly Label[]): Label[] {
  const sources = new Set(autoSources(labels));
  return labels.filter((l) => sources.has(l.source) && l.text !== '');
}

function pickLabels(
  input: CommandInput,
  labels: readonly Label[],
  everySource = false,
) {
  const sourceFlag = str(input.values, 'source');
  if (
    sourceFlag !== undefined &&
    sourceFlag !== 'all' &&
    !SOURCES.includes(sourceFlag as LabelSource)
  )
    throw usage('--source is one of: shx, text, note, all.');
  const counts = { shx: 0, text: 0, note: 0 };
  for (const l of labels) counts[l.source]++;
  // A CAD plot's own labels are its stroke-font text; font text on such a
  // sheet is mostly the background plan, so a plain listing leaves it out.
  // A search, a size count and the tags look everywhere: a real label may be
  // in either.
  const searching = everySource || str(input.values, 'match') !== undefined;
  const auto =
    !searching && counts.shx + counts.note >= 20
      ? ['shx', 'note']
      : [...SOURCES];
  const sources = new Set<string>(
    sourceFlag === undefined
      ? auto
      : sourceFlag === 'all'
        ? SOURCES
        : [sourceFlag],
  );
  const area = areaOf(input.values);
  const test = matcher(str(input.values, 'match'));
  const picked = labels.filter(
    (l) =>
      sources.has(l.source) &&
      l.text !== '' &&
      inArea(area, (l.x0 + l.x1) / 2, (l.y0 + l.y1) / 2) &&
      (!test || test(l.text)),
  );
  const left = SOURCES.filter((s) => !sources.has(s) && counts[s] > 0);
  return {
    picked,
    area,
    filtered: test !== null || !wholeSheet(area),
    hiddenNote:
      sourceFlag === undefined && left.length
        ? `${left.map((s) => `${counts[s]} ${s === 'text' ? 'font text' : s} labels`).join(' and ')} not shown; add --source all`
        : null,
  };
}

export function labels(input: CommandInput): string {
  if (list(input.values, 'count').length) return countLabels(input);
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const { picked, filtered, hiddenNote } = pickLabels(
    input,
    sheet.labels,
    input.values.sizes === true,
  );
  const fontTextStatus = fontStatus(sheet);
  const head: Row = { file: name, also: hiddenNote, ...fontTextStatus };
  if (input.values.sizes === true) {
    // One row per way a size is written: with a system code, with a slope,
    // or alone. A size written alone belongs to a tag.
    const kinds = new Map<
      string,
      { code: string; size: string; slope: string; labels: number }
    >();
    for (const s of sizeLabels(picked)) {
      const slope =
        /-\s*(\d+(?:\.\d+)?)\s*%/.exec(s.text)?.[1] ??
        /%\s*(\d+(?:\.\d+)?)\s*-/.exec(s.text)?.[1];
      const key = `${s.code ?? ''}|${s.size}|${slope ?? ''}`;
      const e = kinds.get(key) ?? {
        code: s.code ?? '-',
        size: s.size,
        slope: slope ? `${slope}%` : '-',
        labels: 0,
      };
      e.labels++;
      kinds.set(key, e);
    }
    const rows: Row[] = [...kinds.values()].sort(
      (a, b) =>
        b.labels - a.labels ||
        a.size.localeCompare(b.size) ||
        a.code.localeCompare(b.code),
    );
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      ...fontTextStatus,
      sizes: rows,
    });
    return listOutput({
      key: 'sizes',
      summary: rows.length
        ? `${plural(rows.length, 'way')} a pipe size is written, in ${plural(
            rows.reduce((s, r) => s + (r.labels as number), 0),
            'label',
          )}`
        : '0 labels name a pipe size',
      head: { ...head, saved },
      rows: full ? rows : rows.slice(0, limit),
      columns: ['code', 'size', 'slope', 'labels'],
      full,
      narrower: 'drawing-axi labels <file.pdf> --sizes --region <x0,y0,x1,y1>',
      help: rows.length
        ? [
            'Run `drawing-axi measure <file.pdf> --group <name>=<layer>` to put sizes on runs',
            'Run `drawing-axi tags <file.pdf>` for sizes written inside riser tags',
          ]
        : ['Run `drawing-axi labels <file.pdf>` for every label'],
    });
  }
  if (input.values.each === true) {
    const rows: Row[] = [...picked]
      .sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)
      .map((l) => ({
        text: l.text,
        x: Math.round((l.x0 + l.x1) / 2),
        y: Math.round((l.y0 + l.y1) / 2),
        source: l.source,
        // The stored text, where decoding changed it. A broken font map is
        // named here instead, so the letters are not taken as what was stored.
        ...(full
          ? {
              stored: l.unreliable
                ? 'unreliable'
                : l.raw.trim() === l.text
                  ? null
                  : l.raw,
            }
          : {}),
      }));
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      ...fontTextStatus,
      labels: rows,
    });
    const shown = full ? rows : rows.slice(0, limit);
    return listOutput({
      key: 'labels',
      summary: rows.length
        ? `${countLine(shown.length, rows.length, 'label')}${filtered ? ' matching' : ''}, top of the sheet first`
        : `0 labels${filtered ? ' match' : ''}`,
      head: { ...head, saved },
      rows: shown,
      columns: full
        ? ['text', 'x', 'y', 'source', 'stored']
        : ['text', 'x', 'y', 'source'],
      full,
      narrower: 'drawing-axi labels <file.pdf> --each --region <x0,y0,x1,y1>',
      help: rows.length
        ? [
            'Run `drawing-axi render <file.pdf> --region <x0,y0,x1,y1> --labels --out <file.png>` to see a label in its place',
          ]
        : [
            'Run `drawing-axi labels <file.pdf>` without filters for every label',
          ],
    });
  }
  const groups = new Map<string, { count: number; first: Label }>();
  for (const l of picked) {
    const g = groups.get(l.text);
    if (g) g.count++;
    else groups.set(l.text, { count: 1, first: l });
  }
  const rows: Row[] = [...groups]
    .map(([text, g]) => ({
      text,
      count: g.count,
      at: `${Math.round((g.first.x0 + g.first.x1) / 2)},${Math.round((g.first.y0 + g.first.y1) / 2)}`,
    }))
    .sort(
      (a, b) =>
        b.count - a.count || String(a.text).localeCompare(String(b.text)),
    );
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    ...fontTextStatus,
    labels: rows,
  });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'labels',
    summary: rows.length
      ? `${countLine(shown.length, rows.length, 'different label')} from ${plural(picked.length, 'label')}${filtered ? ' matching' : ''}, most frequent first`
      : `0 labels${filtered ? ' match' : ''}`,
    head: { ...head, saved },
    rows: shown,
    columns: ['text', 'count', 'at'],
    full,
    narrower: 'drawing-axi labels <file.pdf> --match <text>',
    help: rows.length
      ? [
          'Run `drawing-axi labels <file.pdf> --match <text> --each` for where each one is',
          'Run `drawing-axi labels <file.pdf> --sizes` for the pipe sizes the labels name',
        ]
      : ['Run `drawing-axi labels <file.pdf>` without filters for every label'],
  });
}

/** A legend caption's place and a label's middle this close, in points, are one label. */
const CAPTION_NEAR = 3;

/**
 * The legend `legend` and `summary` find on the whole sheet: the box round
 * its captions and samples, 10 points out, and its captions. Null when the
 * sheet has no legend lines.
 */
function sheetLegend(sheet: Sheet): {
  box: [number, number, number, number];
  captions: Array<{ text: string; x: number; y: number }>;
} | null {
  const entries = legendOf(sheet, autoLabels(sheet.labels), {
    region: null,
    exclude: [],
  });
  if (!entries.length) return null;
  return {
    box: legendBox(entries),
    captions: entries.map((e) => ({
      text: countText(e.text),
      x: Math.round(e.x),
      y: Math.round(e.y),
    })),
  };
}

/** The box round legend lines and their samples, 10 points out. */
function legendBox(
  entries: readonly LegendEntry[],
): [number, number, number, number] {
  return [
    Math.floor(Math.min(...entries.map((e) => e.x0)) - 10),
    Math.floor(Math.min(...entries.map((e) => e.y0)) - 10),
    Math.ceil(Math.max(...entries.map((e) => e.x1)) + 10),
    Math.ceil(Math.max(...entries.map((e) => e.y1)) + 10),
  ];
}

/** At most this many texts in one --count call, each at most this long. */
const MAX_COUNT_TEXTS = 50;
const MAX_COUNT_CHARS = 200;
/** Labels of one text this close on paper, in points (1 mm), are one place. */
const SAME_PLACE = 72 / 25.4;

/**
 * A label's text as --count compares it: NFC, without invisible format
 * characters such as a soft hyphen or a direction mark, spaces run together,
 * trimmed. Nothing else changes: case, dots and quotes stay.
 */
export const countText = (s: string): string =>
  s
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

/** What a --count row counts, in the answer and the saved JSON. */
const COUNTED =
  'labels whose whole text is the text or a variant, after trimming and NFC, invisible characters left out; one a place, two within 1 mm being one drawn twice; size is the pipe size written inside the closed outline round the label (a tag frame), when there is one';

/**
 * --count '<text>[|<variant>...]': the labels that read a text exactly, one a
 * place, by the size written in their tag frame. The rows go to `bill
 * --counts`, which prices them per floor.
 */
function countLabels(input: CommandInput): string {
  for (const flag of ['each', 'sizes', 'match'] as const)
    if (input.values[flag] !== undefined)
      throw usage(
        `--count counts exact texts; leave out --${flag}, or run it in a call of its own.`,
      );
  const specs = list(input.values, 'count');
  if (specs.length > MAX_COUNT_TEXTS)
    throw usage(`Give at most ${MAX_COUNT_TEXTS} --count texts.`);
  const owner = new Map<string, number>();
  const wanted = specs.map((spec, i) => {
    if (spec.length > MAX_COUNT_CHARS)
      throw usage(`A --count text is at most ${MAX_COUNT_CHARS} characters.`);
    const variants = [
      ...new Set(spec.split('|').map(countText).filter(Boolean)),
    ];
    if (!variants.length)
      throw usage(
        "--count takes a label's text, and any other spellings after |: --count 'FD|F.D.'.",
      );
    for (const v of variants) {
      if (owner.has(v))
        throw usage(
          `--count gives one text twice: ${v}. Give each text and variant once.`,
        );
      owner.set(v, i);
    }
    return { text: variants[0] as string, variants };
  });
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked, area } = pickLabels(input, sheet.labels, true);
  const frames = tagFrames(sheet);
  const sizeLabels = sheet.labels.filter((l) => l.text !== '');
  // The legend box `legend` and `summary` find: a label in it is the
  // legend's sample, unless the legend reads it as a caption.
  const keepLegend = input.values['keep-legend'] === true;
  const found = keepLegend ? null : sheetLegend(sheet);
  const inLegend = (l: Label): boolean => {
    if (!found) return false;
    const x = (l.x0 + l.x1) / 2;
    const y = (l.y0 + l.y1) / 2;
    const [x0, y0, x1, y1] = found.box;
    if (x < x0 || x > x1 || y < y0 || y > y1) return false;
    const t = countText(l.text);
    return !found.captions.some(
      (c) => c.text === t && Math.hypot(c.x - x, c.y - y) <= CAPTION_NEAR,
    );
  };
  // Places of each text: labels of it within 1 mm are one drawn twice.
  const placesOf = (from: readonly Label[]) => {
    const places = wanted.map(
      () => [] as Array<{ x: number; y: number; size: string | null }>,
    );
    const legendOut = wanted.map(() => 0);
    let twice = 0;
    for (const l of [...from].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
      const i = owner.get(countText(l.text));
      if (i === undefined) continue;
      const x = (l.x0 + l.x1) / 2;
      const y = (l.y0 + l.y1) / 2;
      const here = places[i] as Array<{
        x: number;
        y: number;
        size: string | null;
      }>;
      if (inLegend(l)) {
        legendOut[i] = (legendOut[i] ?? 0) + 1;
        continue;
      }
      const frame = frameRound(l, frames);
      const size = frame ? sizeInFrame(l, frame, sizeLabels) : null;
      const same = here.find((p) => Math.hypot(p.x - x, p.y - y) <= SAME_PLACE);
      if (same) {
        twice++;
        same.size ??= size;
        continue;
      }
      here.push({ x, y, size });
    }
    return { places, legendOut, twice };
  };
  const { places, legendOut, twice } = placesOf(picked);
  // With --region, the same texts on the rest of the sheet.
  const outside = area.region
    ? placesOf(
        pickLabels(
          { ...input, values: { ...input.values, region: undefined } },
          sheet.labels,
          true,
        ).picked,
      ).places.map((p, i) => p.length - (places[i]?.length ?? 0))
    : null;
  const counts = wanted.flatMap((w, i) => {
    const bySize = new Map<string, Array<{ x: number; y: number }>>();
    for (const p of places[i] ?? []) {
      const k = p.size ?? '';
      const list = bySize.get(k);
      if (list) list.push(p);
      else bySize.set(k, [p]);
    }
    if (!bySize.size)
      return [
        {
          text: w.text,
          variants: w.variants,
          size: null,
          places: [],
          index: i,
          first: true,
        },
      ];
    return [...bySize]
      .sort(
        (a, b) =>
          (a[0] === '' ? 1 : 0) - (b[0] === '' ? 1 : 0) ||
          b[1].length - a[1].length ||
          a[0].localeCompare(b[0], undefined, { numeric: true }),
      )
      .map(([size, at], j) => ({
        text: w.text,
        variants: w.variants,
        size: size || null,
        places: at,
        index: i,
        first: j === 0,
      }));
  });
  const rows: Row[] = counts.map((c) => ({
    text: c.text,
    size: c.size ?? '-',
    count: c.places.length,
    at: c.places[0]
      ? `${Math.round(c.places[0].x)},${Math.round(c.places[0].y)}`
      : '-',
  }));
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      file: name,
      page: sheet.page,
      ...fontTextStatus,
      counted: COUNTED,
      settings: {
        region: area.region,
        exclude: area.exclude,
        source: str(input.values, 'source') ?? 'all',
        keep_legend: keepLegend,
      },
      legend_box: found ? found.box : null,
      counts: counts.map((c) => ({
        text: c.text,
        variants: c.variants,
        size: c.size,
        count: c.places.length,
        places: c.places.map((p) => [
          Math.round(p.x * 10) / 10,
          Math.round(p.y * 10) / 10,
        ]),
        // The legend's samples left out, on the text's first row.
        left_out: c.first ? (legendOut[c.index] ?? 0) : 0,
        ...(outside && c.first
          ? { outside_region: outside[c.index] ?? 0 }
          : {}),
      })),
    }),
  );
  const total = counts.reduce((a, c) => a + c.places.length, 0);
  const none = wanted.filter((_, i) => !(places[i] ?? []).length);
  const sized = counts
    .filter((c) => c.size)
    .reduce((a, c) => a + c.places.length, 0);
  const shown = full ? rows : rows.slice(0, limit);
  const legendN = legendOut.reduce((a, n) => a + n, 0);
  const more = outside
    ? wanted
        .map((w, i) => ({ text: w.text, n: outside[i] ?? 0 }))
        .filter((o) => o.n > 0)
    : [];
  return listOutput({
    key: 'counts',
    summary: `${plural(total, 'place')} of ${plural(wanted.length, 'text')} counted, in ${plural(rows.length, 'row')}${sized ? `, ${sized} sized by their tag frame` : ''}${twice ? `; ${plural(twice, 'label')} drawn twice at one place counted once` : ''}`,
    head: {
      file: name,
      ...fontTextStatus,
      counted: COUNTED,
      legend_box:
        found && legendN
          ? `${found.box.join(',')}: ${plural(legendN, 'label')} in it left out as the legend's samples; add --keep-legend to count them`
          : keepLegend
            ? 'kept: --keep-legend counts labels in the legend box'
            : null,
      outside_region: more.length
        ? `${more.map((o) => `${o.text}: ${o.n} more outside the region`).join('; ')}. Run without --region to count the whole sheet, and use --exclude for a box to leave out`
        : null,
      not_found: none.length
        ? `${none.map((w) => w.text).join(', ')}: no label reads it exactly, so its row is 0`
        : null,
      saved,
    },
    rows: shown,
    columns: ['text', 'size', 'count', 'at'],
    full,
    narrower:
      "drawing-axi labels <file.pdf> --count '<text>' --region <x0,y0,x1,y1>",
    help: [
      ...(none.length
        ? [
            "Run `drawing-axi labels <file.pdf> --match <text>` for how the sheet writes a text with 0, then add it as a variant: --count '<text>|<variant>'",
          ]
        : []),
      'Run `drawing-axi bill <summary.json>... --counts <floor>=<counts.json> --xlsx <file.xlsx>` to price each row per floor, the legend samples left out',
    ],
  });
}

/** What a tags row counts, in the answer and the saved JSON. */
const TAGGED =
  'tags: an identifier with a pipe size written under or over it, by series, size and the shape of the closed outline (frame) round both; a letter alone or a number with a sub-number counts only inside a frame it shares with its size. risers: one label holding a series, a pipe size and a direction word, by series and size; one drawn twice at a place counted once';

/** The direction words a riser label holds, from --risers, or none. */
function riserWords(input: CommandInput): string[] {
  const flag = str(input.values, 'risers');
  if (flag === undefined) return [...RISER_WORDS];
  if (flag === 'none') return [];
  if (flag.length > 200) throw usage('--risers is at most 200 characters.');
  const words = [
    ...new Set(
      flag
        .split('|')
        .map((w) => w.trim())
        .filter(Boolean),
    ),
  ];
  if (!words.length)
    throw usage(
      "--risers takes the words that mark a riser, joined by |: --risers 'UP|DN'. Give none to count no risers.",
    );
  return words;
}

/** A frame's shape as written in a row: none for a tag with no frame. */
const frameName = (t: Tag): string => t.frame?.shape ?? 'none';

export function tags(input: CommandInput): string {
  const words = riserWords(input);
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked, area } = pickLabels(input, sheet.labels, true);
  const frames = tagFrames(sheet);
  const found = findTags(picked, frames);
  const unclear: Label[] = [];
  const risers = findRisers(picked, words, unclear);
  const firstUnclear = unclear[0];
  const unclearLine = firstUnclear
    ? `${plural(unclear.length, 'label')} with a direction word and two size pieces, as right-to-left text can split one size, not counted as risers, first at ${Math.round((firstUnclear.x0 + firstUnclear.x1) / 2)},${Math.round((firstUnclear.y0 + firstUnclear.y1) / 2)}: render that place and read the size, never guess it`
    : null;
  // The legend's frame samples are read from the whole sheet: the legend may
  // lie outside the region asked for.
  const samples = frameSamples(
    sheet,
    sheet.labels.filter((l) => l.text !== ''),
  );
  // Level tags and depth labels look like tags with a number, and are not:
  // they give heights. Said, so they are never counted as fixtures.
  const levelTags = findLevelTags(picked);
  const pairs = pairsOf(levelTags);
  const depths = picked.filter((l) => isDepthLabel(l.text)).length;
  const heights = {
    level_tags: levelTags.length
      ? `${plural(levelTags.length, 'level tag')} (T.L./I.L.${pairs ? `, ${pairs} of them pairs` : ''}): pipe levels at a point, not fixtures, manholes or drains`
      : null,
    depth_labels: depths
      ? `${plural(depths, 'depth label')} (H=): each names a chamber or a pit. Run \`drawing-axi symbols <file.pdf> --by style\` for the outlines they name`
      : null,
  };
  const places = found.map((t) => ({
    tag: t.id,
    series: t.series,
    size: t.size,
    frame: frameName(t),
    x: Math.round(t.x),
    y: Math.round(t.y),
  }));
  const riserPlaces = risers.map((r) => ({
    text: r.text,
    series: r.series,
    size: r.size,
    direction: r.direction,
    x: Math.round(r.x),
    y: Math.round(r.y),
  }));
  const settings = {
    region: area.region,
    exclude: area.exclude,
    source: str(input.values, 'source') ?? 'all',
    risers: words.length ? words.join('|') : 'none',
  };
  const help =
    found.length || risers.length
      ? [
          'Run `drawing-axi tags <file.pdf> --each` for where each tag is',
          'Run `drawing-axi bill <summary.json>... --counts <floor>=<tags.json> --xlsx <file.xlsx>` to price each series and size per floor, times its storeys',
        ]
      : [
          'Run `drawing-axi labels <file.pdf> --sizes` for the sizes the sheet names in other ways',
        ];
  if (input.values.each === true) {
    const rows: Row[] = [
      ...found
        .map((t) => ({
          tag: t.id,
          size: t.size,
          frame: frameName(t),
          x: Math.round(t.x),
          y: Math.round(t.y),
        }))
        .sort((a, b) =>
          a.tag.localeCompare(b.tag, undefined, { numeric: true }),
        ),
      ...risers.map((r) => ({
        tag: r.text,
        size: r.size,
        frame: 'riser label',
        x: Math.round(r.x),
        y: Math.round(r.y),
      })),
    ];
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      ...fontTextStatus,
      tags: places,
      risers: riserPlaces,
    });
    const shown = full ? rows : rows.slice(0, limit);
    return listOutput({
      key: 'tags',
      summary: rows.length
        ? `${countLine(shown.length, rows.length, 'tag')} with a size${risers.length ? `, ${plural(risers.length, 'riser label')} among them` : ''}`
        : '0 tags with a size',
      head: {
        file: name,
        ...fontTextStatus,
        ...heights,
        risers_unclear: unclearLine,
        saved,
      },
      rows: shown,
      columns: ['tag', 'size', 'frame', 'x', 'y'],
      full,
      narrower: 'drawing-axi tags <file.pdf> --each --region <x0,y0,x1,y1>',
      help,
    });
  }
  const groups = new Map<
    string,
    { series: string; size: string; frame: string; tags: Tag[] }
  >();
  for (const t of found) {
    const key = `${t.series}|${t.size}|${frameName(t)}`;
    const g = groups.get(key);
    if (g) g.tags.push(t);
    else
      groups.set(key, {
        series: t.series,
        size: t.size,
        frame: frameName(t),
        tags: [t],
      });
  }
  // The legend line of each frame: the sample of the same shape and about
  // the same size, by its caption.
  const unmatched = new Set<string>();
  const legendOfGroup = (g: { frame: string; tags: Tag[] }): string | null => {
    const framed = g.tags.map((t) => t.frame).filter((f) => f !== null);
    const f = framed[Math.floor(framed.length / 2)];
    if (!f) return null;
    const captions = [...new Set(samplesOf(f, samples).map((s) => s.caption))];
    if (!captions.length) unmatched.add(g.frame);
    return captions.length ? captions.join(' | ') : null;
  };
  const tagRows = [...groups.values()]
    .map((g) => ({
      series: g.series,
      size: g.size,
      frame: g.frame,
      count: g.tags.length,
      legend: legendOfGroup(g),
      tags: g.tags
        .map((t) => t.id)
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .join(' '),
    }))
    .sort(
      (a, b) =>
        a.series.localeCompare(b.series) ||
        a.size.localeCompare(b.size, undefined, { numeric: true }) ||
        a.frame.localeCompare(b.frame),
    );
  const riserGroups = new Map<
    string,
    { series: string; size: string; directions: string[] }
  >();
  for (const r of risers) {
    const key = `${r.series}|${r.size}`;
    const g = riserGroups.get(key);
    if (g) g.directions.push(r.direction);
    else
      riserGroups.set(key, {
        series: r.series,
        size: r.size,
        directions: [r.direction],
      });
  }
  const riserRows = [...riserGroups.values()]
    .map((g) => ({
      series: g.series,
      size: g.size,
      frame: 'riser label',
      count: g.directions.length,
      legend: null,
      tags: g.directions.join(' '),
    }))
    .sort(
      (a, b) =>
        a.series.localeCompare(b.series) ||
        a.size.localeCompare(b.size, undefined, { numeric: true }),
    );
  const rows: Row[] = [...tagRows, ...riserRows];
  const saved = save(
    input.io,
    str(input.values, 'save'),
    seal({
      file: name,
      page: sheet.page,
      ...fontTextStatus,
      counted: TAGGED,
      settings,
      legend_samples: samples.map((s) => ({
        shape: s.shape,
        caption: s.caption,
        at: `${Math.round(s.x)},${Math.round(s.y)}`,
      })),
      tags: tagRows,
      places,
      risers: riserRows.map(({ frame: _, legend: __, ...r }) => r),
      riser_places: riserPlaces,
    }),
  );
  const framedN = found.filter((t) => t.frame).length;
  const noLegend = [...unmatched];
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'tags',
    summary: rows.length
      ? `${plural(found.length, 'tag')} with a size${framedN ? `, ${framedN} of them in a frame` : ''}${risers.length ? `, and ${plural(risers.length, 'riser label')}` : ''}, in ${countLine(shown.length, rows.length, 'row')} by series, size and frame`
      : '0 tags with a size: the sheet marks no identifier with a size beside it, and no label names a riser with a size and a direction',
    head: {
      file: name,
      ...fontTextStatus,
      ...heights,
      legend_samples: samples.length
        ? samples
            .map((s) => `${s.shape}: ${s.caption}`)
            .filter((v, i, all) => all.indexOf(v) === i)
            .join('; ')
        : null,
      no_legend: noLegend.length
        ? `no legend sample of a ${noLegend.join(', ')} frame of that size beside a caption: read the legend for what these tags are, never guess`
        : null,
      risers: words.length ? null : 'not counted: --risers none',
      risers_unclear: unclearLine,
      saved,
    },
    rows: shown,
    columns: full
      ? ['series', 'size', 'frame', 'count', 'legend', 'tags']
      : ['series', 'size', 'frame', 'count', 'legend'],
    full,
    narrower: 'drawing-axi tags <file.pdf> --region <x0,y0,x1,y1>',
    help,
  });
}

/**
 * The measure hint. When a sample's layer is drawn in more than one colour,
 * the group names that sample's colour, so the other colour is not measured
 * with it.
 */
function measureHint(sheet: Sheet, entries: readonly LegendEntry[]): string {
  const colours = new Map<number, Set<number>>();
  for (const stroke of sheet.strokes) {
    let set = colours.get(stroke.layer);
    if (!set) {
      set = new Set();
      colours.set(stroke.layer, set);
    }
    set.add(stroke.color);
  }
  const qualified: string[] = [];
  for (const entry of entries) {
    if ((colours.get(entry.layer)?.size ?? 0) < 2) continue;
    const name = sheet.layers[entry.layer]?.name ?? NO_LAYER;
    const spec = `${name}@${colorHex(entry.color)}`;
    if (!qualified.includes(spec)) qualified.push(spec);
  }
  if (!qualified.length)
    return 'Run `drawing-axi measure <file.pdf> --group <name>=<layer> --group <name>=<layer> --exclude <box>` with these layers, one group per system and the box left out';
  const listed = qualified.slice(0, 8).join(', ');
  return `Run \`drawing-axi measure <file.pdf> --group <name>=<layer>@#rrggbb --exclude <box>\` and name the sample colour where a layer holds more than one: ${listed}`;
}

export function legend(input: CommandInput): string {
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 40);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked, area } = pickLabels(input, sheet.labels);
  const entries = legendOf(sheet, picked, area);
  const rows: Row[] = entries.map((e) => ({
    text: e.text,
    layer: sheet.layers[e.layer]?.name ?? NO_LAYER,
    color: colorHex(e.color),
    at: `${Math.round(e.x)},${Math.round(e.y)}`,
  }));
  // The box round the captions and their samples: what a takeoff leaves out.
  const box = entries.length ? legendBox(entries).join(',') : null;
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    ...fontTextStatus,
    box,
    legend: rows,
  });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'legend',
    summary: rows.length
      ? `${countLine(shown.length, rows.length, 'legend line')} paired with the layer its sample is drawn on`
      : '0 legend lines found: no caption has a sample line beside it',
    head: { file: name, ...fontTextStatus, box, saved },
    rows: shown,
    columns: ['text', 'layer', 'color', 'at'],
    full,
    narrower: 'drawing-axi legend <file.pdf> --region <x0,y0,x1,y1>',
    help: rows.length
      ? [
          measureHint(sheet, entries),
          'Run `drawing-axi layers <file.pdf>` for layers the legend does not name',
        ]
      : [
          'Run `drawing-axi labels <file.pdf> --match <legend word> --each` to find the legend, then `drawing-axi legend <file.pdf> --region <x0,y0,x1,y1>` round it',
          'Run `drawing-axi layers <file.pdf>` to tell systems apart by layer name and colour',
        ],
  });
}
