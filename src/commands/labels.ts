// `labels`: the text on the sheet, grouped or one by one. `tags`: riser tags
// paired with their sizes.

import type { CommandInput } from '../cli/table.ts';
import {
  LEGEND_CONFIDENCE,
  type LegendEntry,
  readsAsNote,
} from '../drawing/legend.ts';
import { findLevelTags, isDepthLabel, pairsOf } from '../drawing/levels.ts';
import {
  colorHex,
  type Label,
  type LabelSource,
  type Sheet,
} from '../drawing/model.ts';
import { sizeLabels } from '../drawing/sizes.ts';
import {
  findTags,
  frameRound,
  sizeInFrame,
  tagFrames,
} from '../drawing/tags.ts';
import { usage } from '../errors.ts';
import { countLine, listOutput, plural, type Row } from '../output/views.ts';
import {
  areaOf,
  inArea,
  legendConfidenceOf,
  legendOf,
  legendTests,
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
  // Places of each text: labels of it within 1 mm are one drawn twice.
  const places = wanted.map(
    () => [] as Array<{ x: number; y: number; size: string | null }>,
  );
  let twice = 0;
  for (const l of [...picked].sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0)) {
    const i = owner.get(countText(l.text));
    if (i === undefined) continue;
    const x = (l.x0 + l.x1) / 2;
    const y = (l.y0 + l.y1) / 2;
    const frame = frameRound(l, frames);
    const size = frame ? sizeInFrame(l, frame, sizeLabels) : null;
    const here = places[i] as Array<{
      x: number;
      y: number;
      size: string | null;
    }>;
    const same = here.find((p) => Math.hypot(p.x - x, p.y - y) <= SAME_PLACE);
    if (same) {
      twice++;
      same.size ??= size;
      continue;
    }
    here.push({ x, y, size });
  }
  const counts = wanted.flatMap((w, i) => {
    const bySize = new Map<string, Array<{ x: number; y: number }>>();
    for (const p of places[i] ?? []) {
      const k = p.size ?? '';
      const list = bySize.get(k);
      if (list) list.push(p);
      else bySize.set(k, [p]);
    }
    if (!bySize.size)
      return [{ text: w.text, variants: w.variants, size: null, places: [] }];
    return [...bySize]
      .sort(
        (a, b) =>
          (a[0] === '' ? 1 : 0) - (b[0] === '' ? 1 : 0) ||
          b[1].length - a[1].length ||
          a[0].localeCompare(b[0], undefined, { numeric: true }),
      )
      .map(([size, at]) => ({
        text: w.text,
        variants: w.variants,
        size: size || null,
        places: at,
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
      },
      counts: counts.map((c) => ({
        text: c.text,
        variants: c.variants,
        size: c.size,
        count: c.places.length,
        places: c.places.map((p) => [
          Math.round(p.x * 10) / 10,
          Math.round(p.y * 10) / 10,
        ]),
      })),
    }),
  );
  const total = counts.reduce((a, c) => a + c.places.length, 0);
  const none = wanted.filter((_, i) => !(places[i] ?? []).length);
  const sized = counts
    .filter((c) => c.size)
    .reduce((a, c) => a + c.places.length, 0);
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'counts',
    summary: `${plural(total, 'place')} of ${plural(wanted.length, 'text')} counted, in ${plural(rows.length, 'row')}${sized ? `, ${sized} sized by their tag frame` : ''}${twice ? `; ${plural(twice, 'label')} drawn twice at one place counted once` : ''}`,
    head: {
      file: name,
      ...fontTextStatus,
      counted: COUNTED,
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

export function tags(input: CommandInput): string {
  const { sheet, name } = openSheet(input);
  const limit = positiveInt(input.values, 'limit', 20);
  const full = input.values.full === true;
  const fontTextStatus = fontStatus(sheet);
  const { picked } = pickLabels(input, sheet.labels, true);
  const found = findTags(picked);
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
    x: Math.round(t.x),
    y: Math.round(t.y),
  }));
  const help = found.length
    ? [
        'Run `drawing-axi tags <file.pdf> --each` for where each tag is',
        'Run `drawing-axi labels <file.pdf> --match <text>` to read what a series means in the legend',
      ]
    : [
        'Run `drawing-axi labels <file.pdf> --sizes` for the sizes the sheet names in other ways',
      ];
  if (input.values.each === true) {
    const rows: Row[] = found
      .map((t) => ({
        tag: t.id,
        size: t.size,
        x: Math.round(t.x),
        y: Math.round(t.y),
      }))
      .sort((a, b) => a.tag.localeCompare(b.tag, undefined, { numeric: true }));
    const saved = save(input.io, str(input.values, 'save'), {
      file: name,
      ...fontTextStatus,
      tags: places,
    });
    const shown = full ? rows : rows.slice(0, limit);
    return listOutput({
      key: 'tags',
      summary: rows.length
        ? `${countLine(shown.length, rows.length, 'tag')} with a size`
        : '0 tags with a size',
      head: { file: name, ...fontTextStatus, ...heights, saved },
      rows: shown,
      columns: ['tag', 'size', 'x', 'y'],
      full,
      narrower: 'drawing-axi tags <file.pdf> --each --region <x0,y0,x1,y1>',
      help,
    });
  }
  const groups = new Map<
    string,
    { series: string; size: string; ids: string[] }
  >();
  for (const t of found) {
    const key = `${t.series}|${t.size}`;
    const g = groups.get(key);
    if (g) g.ids.push(t.id);
    else groups.set(key, { series: t.series, size: t.size, ids: [t.id] });
  }
  const rows: Row[] = [...groups.values()]
    .map((g) => ({
      series: g.series,
      size: g.size,
      count: g.ids.length,
      tags: g.ids
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
        .join(' '),
    }))
    .sort(
      (a, b) =>
        a.series.localeCompare(b.series) || a.size.localeCompare(b.size),
    );
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    ...fontTextStatus,
    tags: rows,
    places,
  });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'tags',
    summary: rows.length
      ? `${plural(found.length, 'tag')} with a size, in ${countLine(shown.length, rows.length, 'series and size', 'series and sizes')}`
      : '0 tags with a size: the sheet marks no identifier with a size beside it',
    head: { file: name, ...fontTextStatus, ...heights, saved },
    rows: shown,
    columns: ['series', 'size', 'count', 'tags'],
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
  const tested = legendOf(sheet, picked, area);
  // Over the whole sheet, when no row passes the tests of a legend's, the
  // rows they passed over are listed as a legend not confirmed, with the
  // tests they fail: they are no key, and whoever reads the answer sees
  // what is set aside rather than nothing.
  const passedOver =
    !tested.length && wholeSheet(area)
      ? legendOf(sheet, picked, area, false)
      : [];
  const entries = tested.length ? tested : passedOver;
  const rows: Row[] = entries.map((e) => ({
    text: e.text,
    layer: sheet.layers[e.layer]?.name ?? NO_LAYER,
    color: colorHex(e.color),
    at: `${Math.round(e.x)},${Math.round(e.y)}`,
  }));
  // The box round the captions and their samples: what a takeoff leaves out.
  const box = entries.length
    ? [
        Math.floor(Math.min(...entries.map((e) => e.x0)) - 10),
        Math.floor(Math.min(...entries.map((e) => e.y0)) - 10),
        Math.ceil(Math.max(...entries.map((e) => e.x1)) + 10),
        Math.ceil(Math.max(...entries.map((e) => e.y1)) + 10),
      ].join(',')
    : null;
  // A legend found over the whole sheet is scored; one read in a box the
  // caller drew is the caller's. A doubtful legend is listed, not trusted.
  const confidence = passedOver.length
    ? {
        score: 0,
        confirmed: false,
        doubts: [failedTests(sheet, passedOver)],
      }
    : entries.length && wholeSheet(area)
      ? legendConfidenceOf(sheet, entries)
      : null;
  const doubtful = confidence !== null && !confidence.confirmed;
  const verdict = confidence
    ? {
        confirmed: confidence.confirmed,
        confidence: confidence.score,
        ...(doubtful ? { doubts: confidence.doubts } : {}),
      }
    : {};
  const saved = save(input.io, str(input.values, 'save'), {
    file: name,
    ...fontTextStatus,
    box,
    ...verdict,
    legend: rows,
  });
  const shown = full ? rows : rows.slice(0, limit);
  return listOutput({
    key: 'legend',
    summary: doubtful
      ? `legend not confirmed: ${countLine(shown.length, rows.length, 'line')} beside short lines, confidence ${confidence.score} under ${LEGEND_CONFIDENCE}${confidence.doubts.length ? ` (${confidence.doubts.join('; ')})` : ''}. They may be notes, tags or plan lines, not a key to the systems`
      : rows.length
        ? `${countLine(shown.length, rows.length, 'legend line')} paired with the layer its sample is drawn on`
        : '0 legend lines found: no caption has a sample line beside it',
    head: {
      file: name,
      ...fontTextStatus,
      box,
      ...(doubtful ? { confirmed: 'no' } : {}),
      saved,
    },
    rows: shown,
    columns: ['text', 'layer', 'color', 'at'],
    full,
    narrower: 'drawing-axi legend <file.pdf> --region <x0,y0,x1,y1>',
    help: doubtful
      ? [
          'Run `drawing-axi render <file.pdf> --region <box> --out legend.png` to see whether the box holds the legend',
          'Run `drawing-axi summary <file.pdf> --legend <x0,y0,x1,y1>` with the box round the real legend, once a picture shows it',
          'Run `drawing-axi layers <file.pdf>` to tell systems apart by layer name and colour',
        ]
      : rows.length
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

/**
 * Which tests of a legend row the rows passed over fail, as a doubt: a
 * sample on a layer of a referenced file, a caption that reads as a note,
 * and otherwise a sample joined to other ink of its layer or a caption that
 * is a line of a paragraph.
 */
function failedTests(sheet: Sheet, entries: readonly LegendEntry[]): string {
  const tests = legendTests(sheet);
  let background = 0;
  let notes = 0;
  for (const e of entries)
    if (tests.background?.(e.layer)) background++;
    else if (readsAsNote(e.text, tests.maxWords ?? Infinity)) notes++;
  const joined = entries.length - background - notes;
  const parts = [
    background ? `${background} on layers of referenced files` : null,
    notes ? `${plural(notes, 'caption')} written as a note` : null,
    joined
      ? `${joined} with a sample joined to other ink of its layer, or a caption in a paragraph`
      : null,
  ].filter((p) => p !== null);
  return `no line passes the tests of a legend row: ${parts.join(', ')}`;
}
