// The closed list of edits `drawing-axi edit` makes, checked in full before
// the drawing is touched. Positions are sheet points from the top-left
// corner, as every other command prints them.

import { readFileSync, statSync } from 'node:fs';
import { parseColor } from '../drawing/model.ts';
import { AxiError } from '../errors.ts';

export const LIMITS = {
  bytes: 4 * 1024 * 1024,
  ops: 2000,
  points: 10_000,
  areas: 500,
  name: 100,
  text: 500,
  coordinate: 1e6,
};

export type Pt = [number, number];
export type Box4 = [number, number, number, number];
/** A box [x0, y0, x1, y1], or a polygon of three or more points, such as a cloud's outline. */
export type Region = Box4 | Pt[];

/** A named part of the sheet `--keep-out` reports on, less its holes. */
export interface Area {
  name: string;
  region: Region;
  holes: Region[];
}

/** What a `--keep-out` file asks for. */
export interface AreasFile {
  areas: Area[];
  /** Pieces of one unchanged line at most this far apart are one run, in points. */
  gap: number;
  /** A shorter unchanged line is counted and not listed, in points. */
  min: number;
}

export interface Filter {
  /** 0xRRGGBB. */
  color?: number;
  layer?: string;
}

export type Op =
  | {
      op: 'set_text';
      at: Pt;
      text?: string;
      value: string;
      like?: Pt;
      region?: Region;
    }
  | { op: 'add_text'; at: Pt; value: string; like: Pt; text?: string }
  | ({
      op: 'restyle_run';
      at: Pt;
      /** Distance between the two outlines' centres, in points. */
      width: number;
      region?: Region;
      gap: number;
    } & Filter)
  | ({
      op: 'delete_run';
      at?: Pt;
      from?: Pt;
      to?: Pt;
      region?: Region;
      gap: number;
    } & Filter)
  | ({
      op: 'reroute';
      at?: Pt;
      from?: Pt;
      to?: Pt;
      region?: Region;
      /** How far pieces of the old run may sit apart and still be one run. */
      gap: number;
      /** The new centre. A bend is an arc of radius half the outline gap. */
      points: Pt[];
      /** A point on the run to copy. Omitted copies the run being replaced. */
      like?: Pt;
      width?: number;
      dash?: number[];
      /**
       * Outline spacing. Omitted copies the old run. Null draws one line.
       */
      spacing?: number | null;
    } & Filter)
  | {
      op: 'add_polyline';
      points: Pt[];
      /** Omitted when `like` supplies the run's colour. */
      color?: number;
      /** Omitted when `like` supplies the stroke width. */
      width?: number;
      closed: boolean;
      /** Omitted when `like` supplies the dash. Empty draws a solid line. */
      dash?: number[];
      /**
       * Distance between two outlines. Null draws the one line through
       * `points`. Omitted when `like` supplies the run's gap.
       */
      gap?: number | null;
      /** A point on the run whose colour, width, dash and gap are copied. */
      like?: Pt;
    }
  | {
      op: 'add_arrow';
      /** The tip, when the head is copied in place with its own direction. */
      at?: Pt;
      /** A point on the run the head follows. The tip sits on that run. */
      along?: Pt;
      /** A point on the arrow whose direction, size and style are copied. */
      like: Pt;
    }
  | {
      op: 'add_cloud';
      points: Pt[];
      color: number;
      width: number;
      arc: number;
    }
  | {
      /**
       * A highlight comment over the label at `at`, sized to the text an
       * operation of the same edit writes there.
       */
      op: 'highlight_text';
      at: Pt;
      text?: string;
      color: number;
    }
  | {
      /**
       * Everything of one colour inside a region: stroked ink such as a
       * revision cloud, real-font text such as its note, and comments.
       */
      op: 'delete_markup';
      color: number;
      region: Region;
    }
  | {
      /**
       * Every pixel of one colour inside a region, in the pictures the sheet
       * draws: some exports draw a whole system as pictures, not lines.
       */
      op: 'erase_ink';
      color: number;
      region: Region;
      /** How far a pixel's colour may be from `color`, 0 to 255. */
      within: number;
    }
  | {
      op: 'remove_annotations';
      subtypes?: string[];
      color?: number;
      region?: Region;
      subject?: string;
    };

export const OP_NAMES = [
  'set_text',
  'add_text',
  'restyle_run',
  'delete_run',
  'reroute',
  'add_polyline',
  'add_arrow',
  'add_cloud',
  'delete_markup',
  'erase_ink',
  'highlight_text',
  'remove_annotations',
] as const;

/** A field failed checking: the message names the field, never its value. */
export function invalid(field: string, why: string): AxiError {
  return new AxiError('invalid_ops', `${field} ${why}`, { field });
}

/** A JSON file given to a flag: `what` is its list, as a refusal names it. */
function readJson(path: string, what: 'ops' | 'areas'): unknown {
  let size: number;
  try {
    size = statSync(path).size;
  } catch {
    throw new AxiError(
      'not_found',
      what === 'ops'
        ? 'No operations file at the --ops path.'
        : 'No areas file at the --keep-out path.',
    );
  }
  if (size > LIMITS.bytes)
    throw invalid(what, `file is ${size} bytes; the limit is ${LIMITS.bytes}.`);
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw invalid(what, 'file is not valid JSON.');
  }
}

export function readOps(path: string, source: string, page: number) {
  const raw = readJson(path, 'ops');
  return {
    ops: checkOps(raw, { source, page }),
    bound: isObj(raw) && 'source_sha256' in raw,
  };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

function only(
  o: Record<string, unknown>,
  keys: readonly string[],
  field: string,
): void {
  for (const k of Object.keys(o))
    if (!keys.includes(k))
      throw invalid(
        `${field}.${/^[A-Za-z_]{1,30}$/.test(k) ? k : '?'}`,
        `is not a field of this operation; it takes ${keys.join(', ')}.`,
      );
}

function num(v: unknown, field: string, limit = LIMITS.coordinate): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || Math.abs(v) > limit)
    throw invalid(field, `must be a finite number within ±${limit}.`);
  return v;
}

function positive(v: unknown, field: string, max: number): number {
  const n = num(v, field, max);
  if (!(n > 0)) throw invalid(field, `must be above 0 and at most ${max}.`);
  return n;
}

function point(v: unknown, field: string): Pt {
  if (!Array.isArray(v) || v.length !== 2)
    throw invalid(field, 'must be [x, y] in points from the top-left corner.');
  return [num(v[0], `${field}[0]`), num(v[1], `${field}[1]`)];
}

function points(v: unknown, field: string, min: number): Pt[] {
  if (!Array.isArray(v) || v.length < min || v.length > LIMITS.points)
    throw invalid(
      field,
      `must be a list of ${min} to ${LIMITS.points} [x, y] points.`,
    );
  return v.map((p, i) => point(p, `${field}[${i}]`));
}

function box(v: unknown, field: string): Box4 {
  const parts =
    typeof v === 'string' ? v.split(',').map((s) => Number(s.trim())) : v;
  if (!Array.isArray(parts) || parts.length !== 4)
    throw invalid(field, 'must be [x0, y0, x1, y1] or "x0,y0,x1,y1".');
  const [a, b, c, d] = parts.map((p, i) => num(p, `${field}[${i}]`)) as Box4;
  if (a === c || b === d) throw invalid(field, 'must enclose some area.');
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

function region(v: unknown, field: string): Region {
  if (Array.isArray(v) && v.length >= 3 && v.every((p) => Array.isArray(p)))
    return points(v, field, 3);
  return box(v, field);
}

function color(v: unknown, field: string): number {
  const c = typeof v === 'string' ? parseColor(v) : null;
  if (c === null) throw invalid(field, 'must be a colour such as "#ff0000".');
  return c;
}

function text(v: unknown, field: string, empty = false): string {
  if (typeof v !== 'string' || (!v.length && !empty))
    throw invalid(field, 'must be a string of at least one character.');
  if ([...v].length > LIMITS.text)
    throw invalid(field, `is longer than ${LIMITS.text} characters.`);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it refuses
  if (/[\u0000-\u001f\u007f]/.test(v))
    throw invalid(field, 'holds a control character.');
  if (/\p{Cs}/u.test(v)) throw invalid(field, 'holds an unpaired surrogate.');
  return v;
}

function filter(o: Record<string, unknown>, field: string): Filter {
  const out: Filter = {};
  if (o.color !== undefined) out.color = color(o.color, `${field}.color`);
  if (o.layer !== undefined) {
    if (typeof o.layer !== 'string' || !o.layer || o.layer.length > 255)
      throw invalid(`${field}.layer`, 'must be a layer name.');
    out.layer = o.layer;
  }
  return out;
}

/** "1:100" or 100. */
function ratio(v: unknown, field: string): number {
  const m =
    typeof v === 'number'
      ? [String(v), String(v)]
      : typeof v === 'string'
        ? /^\s*(?:1\s*[:/]\s*)?(\d{1,6}(?:\.\d+)?)\s*$/.exec(v)
        : null;
  const n = m ? Number(m[1]) : Number.NaN;
  if (!(n > 0) || n > 100_000)
    throw invalid(field, 'must be a scale such as "1:100".');
  return n;
}

const MM_PER_PT = 25.4 / 72;

/** The gap along a run that still joins its pieces, from mm on paper. */
function gapOf(o: Record<string, unknown>, field: string): number {
  return o.gap_mm === undefined
    ? 3 / MM_PER_PT
    : positive(o.gap_mm, `${field}.gap_mm`, 200) / MM_PER_PT;
}

export function checkOps(
  raw: unknown,
  binding?: { source: string; page: number },
): Op[] {
  const list = isObj(raw) ? raw.ops : raw;
  const bound = isObj(raw) && ('source_sha256' in raw || 'page' in raw);
  if (isObj(raw)) only(raw, ['ops', 'page', 'source_sha256'], 'file');
  if (bound) {
    if (!binding || raw.source_sha256 !== binding.source)
      throw invalid(
        'file.source_sha256',
        'must match the PDF fingerprint from info --full. Read this revision again.',
      );
    if (raw.page !== binding.page)
      throw invalid('file.page', 'must match the selected page.');
  }
  if (!Array.isArray(list))
    throw invalid('ops', 'must be a list, or an object with an "ops" list.');
  if (!list.length) throw invalid('ops', 'is empty: there is nothing to do.');
  if (list.length > LIMITS.ops)
    throw invalid('ops', `holds more than ${LIMITS.ops} operations.`);
  const ops = list.map((item, i) => checkOp(item, `ops[${i}]`));
  if (!bound && ops.some((o) => o.op === 'set_text' && o.like))
    throw invalid(
      'file',
      'set_text with like requires source_sha256 and page from info --full.',
    );
  return ops;
}

function checkOp(item: unknown, field: string): Op {
  if (!isObj(item)) throw invalid(field, 'must be an object.');
  const kind = item.op;
  switch (kind) {
    case 'set_text': {
      only(item, ['op', 'at', 'text', 'value', 'like', 'region'], field);
      if (item.like !== undefined && (item.text === undefined || !item.value))
        throw invalid(
          field,
          'copying a stroke-font label needs text and value.',
        );
      return {
        ...(item.like === undefined
          ? {}
          : { like: point(item.like, `${field}.like`) }),
        ...(item.region === undefined
          ? {}
          : { region: region(item.region, `${field}.region`) }),
        op: kind,
        at: point(item.at, `${field}.at`),
        ...(item.text === undefined
          ? {}
          : { text: text(item.text, `${field}.text`).trim() }),
        // An empty value removes the label.
        value: text(item.value, `${field}.value`, true),
      };
    }
    case 'add_text': {
      only(item, ['op', 'at', 'value', 'like', 'like_text'], field);
      return {
        op: kind,
        at: point(item.at, `${field}.at`),
        value: text(item.value, `${field}.value`),
        like: point(item.like, `${field}.like`),
        ...(item.like_text === undefined
          ? {}
          : { text: text(item.like_text, `${field}.like_text`).trim() }),
      };
    }
    case 'restyle_run': {
      only(
        item,
        [
          'op',
          'at',
          'width_pt',
          'diameter_mm',
          'scale',
          'color',
          'layer',
          'region',
          'gap_mm',
        ],
        field,
      );
      let width: number;
      if (item.width_pt !== undefined) {
        if (item.diameter_mm !== undefined || item.scale !== undefined)
          throw invalid(
            field,
            'takes width_pt, or diameter_mm with scale, not both.',
          );
        width = positive(item.width_pt, `${field}.width_pt`, 500);
      } else {
        if (item.diameter_mm === undefined || item.scale === undefined)
          throw invalid(
            field,
            'needs width_pt, or diameter_mm with the sheet scale ("1:100").',
          );
        const mm = positive(item.diameter_mm, `${field}.diameter_mm`, 100_000);
        width = mm / ratio(item.scale, `${field}.scale`) / MM_PER_PT;
        if (width > 500)
          throw invalid(field, 'gives a band over 500 points wide.');
      }
      return {
        op: kind,
        at: point(item.at, `${field}.at`),
        width,
        gap: gapOf(item, field),
        ...(item.region === undefined
          ? {}
          : { region: region(item.region, `${field}.region`) }),
        ...filter(item, field),
      };
    }
    case 'delete_run': {
      only(
        item,
        ['op', 'at', 'from', 'to', 'color', 'layer', 'region', 'gap_mm'],
        field,
      );
      const f = filter(item, field);
      const out: Op = { op: kind, gap: gapOf(item, field), ...f };
      if (item.region !== undefined)
        out.region = region(item.region, `${field}.region`);
      if (item.at !== undefined) {
        if (item.from !== undefined || item.to !== undefined)
          throw invalid(
            field,
            'takes at (a pipe band) or from and to, not both.',
          );
        out.at = point(item.at, `${field}.at`);
      } else if (item.from !== undefined || item.to !== undefined) {
        out.from = point(item.from, `${field}.from`);
        out.to = point(item.to, `${field}.to`);
        if (out.from[0] === out.to[0] && out.from[1] === out.to[1])
          throw invalid(field, 'from and to must differ.');
      } else if (
        !out.region ||
        (f.color === undefined && f.layer === undefined)
      )
        throw invalid(
          field,
          'needs at (a pipe band), from and to (a run as `runs` prints it), or a region with a color or layer.',
        );
      return out;
    }
    case 'reroute': {
      only(
        item,
        [
          'op',
          'at',
          'from',
          'to',
          'color',
          'layer',
          'region',
          'gap_mm',
          'points',
          'like',
          'width_pt',
          'dash_pt',
          'gap_pt',
        ],
        field,
      );
      const f = filter(item, field);
      const out: Op = {
        op: kind,
        gap: gapOf(item, field),
        points: points(item.points, `${field}.points`, 2),
        ...f,
      };
      if (item.region !== undefined)
        out.region = region(item.region, `${field}.region`);
      if (item.at !== undefined) {
        if (item.from !== undefined || item.to !== undefined)
          throw invalid(
            field,
            'takes at (a pipe band) or from and to, not both.',
          );
        out.at = point(item.at, `${field}.at`);
      } else if (item.from !== undefined || item.to !== undefined) {
        out.from = point(item.from, `${field}.from`);
        out.to = point(item.to, `${field}.to`);
        if (out.from[0] === out.to[0] && out.from[1] === out.to[1])
          throw invalid(field, 'from and to must differ.');
      } else
        throw invalid(
          field,
          'needs at (a pipe band) or from and to (a run as `runs` prints it).',
        );
      if (item.like !== undefined) out.like = point(item.like, `${field}.like`);
      if (item.width_pt !== undefined)
        out.width = positive(item.width_pt, `${field}.width_pt`, 100);
      if (item.dash_pt !== undefined) {
        if (
          !Array.isArray(item.dash_pt) ||
          item.dash_pt.length < 2 ||
          item.dash_pt.length > 8
        )
          throw invalid(
            `${field}.dash_pt`,
            'must be 2 to 8 lengths in points, such as [6, 3].',
          );
        out.dash = item.dash_pt.map((d, i) =>
          positive(d, `${field}.dash_pt[${i}]`, 1000),
        );
      }
      if (item.gap_pt !== undefined)
        out.spacing =
          item.gap_pt === null
            ? null
            : positive(item.gap_pt, `${field}.gap_pt`, 60);
      return out;
    }
    case 'add_polyline': {
      only(
        item,
        [
          'op',
          'points',
          'color',
          'width_pt',
          'closed',
          'dash_pt',
          'gap_pt',
          'like',
        ],
        field,
      );
      const like =
        item.like === undefined ? undefined : point(item.like, `${field}.like`);
      if (item.color === undefined && !like)
        throw invalid(field, 'needs color, or like [x, y] on the run to copy.');
      const dash =
        item.dash_pt === undefined
          ? undefined
          : Array.isArray(item.dash_pt) &&
              item.dash_pt.length >= 2 &&
              item.dash_pt.length <= 8
            ? item.dash_pt.map((d, i) =>
                positive(d, `${field}.dash_pt[${i}]`, 1000),
              )
            : (() => {
                throw invalid(
                  `${field}.dash_pt`,
                  'must be 2 to 8 lengths in points, such as [6, 3].',
                );
              })();
      if (item.closed !== undefined && typeof item.closed !== 'boolean')
        throw invalid(`${field}.closed`, 'must be true or false.');
      return {
        op: kind,
        points: points(item.points, `${field}.points`, 2),
        ...(item.color === undefined
          ? {}
          : { color: color(item.color, `${field}.color`) }),
        ...(item.width_pt === undefined
          ? like
            ? {}
            : { width: 0.5 }
          : { width: positive(item.width_pt, `${field}.width_pt`, 100) }),
        closed: item.closed === true,
        ...(dash === undefined ? (like ? {} : { dash: [] }) : { dash }),
        ...(item.gap_pt === undefined
          ? like
            ? {}
            : { gap: null }
          : { gap: positive(item.gap_pt, `${field}.gap_pt`, 60) }),
        ...(like ? { like } : {}),
      };
    }
    case 'add_arrow': {
      only(item, ['op', 'at', 'along', 'like'], field);
      const at =
        item.at === undefined ? undefined : point(item.at, `${field}.at`);
      const along =
        item.along === undefined
          ? undefined
          : point(item.along, `${field}.along`);
      if (at && along) throw invalid(field, 'takes at or along, not both.');
      if (!at && !along)
        throw invalid(
          field,
          'needs at (the tip) or along (a point on the run).',
        );
      if (item.like === undefined)
        throw invalid(field, 'needs like [x, y] on the arrow to copy.');
      return {
        op: kind,
        ...(at ? { at } : {}),
        ...(along ? { along } : {}),
        like: point(item.like, `${field}.like`),
      };
    }
    case 'add_cloud': {
      only(
        item,
        ['op', 'region', 'points', 'color', 'width_pt', 'arc_pt'],
        field,
      );
      let pts: Pt[];
      if (item.points !== undefined) {
        if (item.region !== undefined)
          throw invalid(field, 'takes region or points, not both.');
        pts = points(item.points, `${field}.points`, 3);
      } else if (item.region !== undefined) {
        const [x0, y0, x1, y1] = box(item.region, `${field}.region`);
        pts = [
          [x0, y0],
          [x1, y0],
          [x1, y1],
          [x0, y1],
        ];
      } else
        throw invalid(
          field,
          'needs region [x0, y0, x1, y1] or points around the change.',
        );
      return {
        op: kind,
        points: pts,
        color: color(item.color, `${field}.color`),
        width:
          item.width_pt === undefined
            ? 0.7
            : positive(item.width_pt, `${field}.width_pt`, 100),
        arc:
          item.arc_pt === undefined
            ? 10
            : positive(item.arc_pt, `${field}.arc_pt`, 1000),
      };
    }
    case 'delete_markup': {
      only(item, ['op', 'color', 'region'], field);
      if (item.color === undefined || item.region === undefined)
        throw invalid(
          field,
          'needs color (the markup colour, as `layers` prints it) and region [x0, y0, x1, y1] or points around it.',
        );
      return {
        op: kind,
        color: color(item.color, `${field}.color`),
        region: region(item.region, `${field}.region`),
      };
    }
    case 'erase_ink': {
      only(item, ['op', 'color', 'region', 'within'], field);
      if (item.color === undefined || item.region === undefined)
        throw invalid(
          field,
          'needs color (the ink, as a render shows it) and region [x0, y0, x1, y1] or points around it.',
        );
      const ink = color(item.color, `${field}.color`);
      if ([16, 8, 0].every((sh) => ((ink >> sh) & 255) > 224))
        throw invalid(`${field}.color`, 'is white or close to it, not ink.');
      const where = region(item.region, `${field}.region`);
      if (flat(where))
        throw invalid(`${field}.region`, 'must enclose some area.');
      return {
        op: kind,
        color: ink,
        region: where,
        within:
          item.within === undefined
            ? 60
            : positive(item.within, `${field}.within`, 128),
      };
    }
    case 'highlight_text': {
      only(item, ['op', 'at', 'text', 'color'], field);
      return {
        op: kind,
        at: point(item.at, `${field}.at`),
        ...(item.text === undefined
          ? {}
          : { text: text(item.text, `${field}.text`).trim() }),
        color:
          item.color === undefined
            ? 0xfff066
            : color(item.color, `${field}.color`),
      };
    }
    case 'remove_annotations': {
      only(item, ['op', 'subtype', 'color', 'region', 'subject'], field);
      const out: Op = { op: kind };
      if (item.subtype !== undefined) {
        const list = Array.isArray(item.subtype)
          ? item.subtype
          : [item.subtype];
        if (
          !list.length ||
          list.some(
            (s) => typeof s !== 'string' || !/^[A-Za-z0-9]{1,40}$/.test(s),
          )
        )
          throw invalid(
            `${field}.subtype`,
            'must be a comment type or a list of them, such as ["Polygon", "Ink"].',
          );
        out.subtypes = list as string[];
      }
      if (item.color !== undefined)
        out.color = color(item.color, `${field}.color`);
      if (item.region !== undefined)
        out.region = region(item.region, `${field}.region`);
      if (item.subject !== undefined)
        out.subject = text(item.subject, `${field}.subject`);
      return out;
    }
    default:
      throw invalid(`${field}.op`, `must be one of ${OP_NAMES.join(', ')}.`);
  }
}

/** Whether a region's corners all lie on one line, so it encloses nothing. */
function flat(r: Region): boolean {
  if (typeof r[0] === 'number') return false;
  const pts = r as Pt[];
  const [x, y] = pts[0] as Pt;
  let far: Pt = [x, y];
  for (const p of pts)
    if (Math.hypot(p[0] - x, p[1] - y) > Math.hypot(far[0] - x, far[1] - y))
      far = p;
  const len = Math.hypot(far[0] - x, far[1] - y);
  return (
    !len ||
    pts.every(
      (p) =>
        Math.abs((p[0] - x) * (far[1] - y) - (p[1] - y) * (far[0] - x)) / len <
        0.01,
    )
  );
}

export function readAreas(path: string): AreasFile {
  return checkAreas(readJson(path, 'areas'));
}

export function checkAreas(raw: unknown): AreasFile {
  const file = isObj(raw) ? raw : { areas: raw };
  const list = file.areas;
  only(file, ['areas', 'gap_mm', 'min_mm'], 'file');
  const gap = gapOf(file, 'file');
  // The least length `runs` prints.
  const min =
    file.min_mm === undefined
      ? 6 / MM_PER_PT
      : positive(file.min_mm, 'file.min_mm', 1000) / MM_PER_PT;
  if (!Array.isArray(list))
    throw invalid(
      'areas',
      'must be a list, or an object with an "areas" list.',
    );
  if (!list.length)
    throw invalid('areas', 'is empty: there is nothing to keep out of.');
  if (list.length > LIMITS.areas)
    throw invalid('areas', `holds more than ${LIMITS.areas} areas.`);
  const names = new Set<string>();
  const enclosing = (v: unknown, field: string): Region => {
    const r = region(v, field);
    if (flat(r)) throw invalid(field, 'must enclose some area.');
    return r;
  };
  const areas = list.map((item, i) => {
    const field = `areas[${i}]`;
    if (!isObj(item)) throw invalid(field, 'must be an object.');
    only(item, ['name', 'region', 'holes'], field);
    const name = text(item.name, `${field}.name`).trim();
    if (!name)
      throw invalid(`${field}.name`, 'must be a string that is not blank.');
    if ([...name].length > LIMITS.name)
      throw invalid(
        `${field}.name`,
        `is longer than ${LIMITS.name} characters.`,
      );
    if (names.has(name))
      throw invalid(
        `${field}.name`,
        'is given twice: the report names each area once.',
      );
    names.add(name);
    const holes = item.holes ?? [];
    if (!Array.isArray(holes))
      throw invalid(`${field}.holes`, 'must be a list of regions.');
    return {
      name,
      region: enclosing(item.region, `${field}.region`),
      holes: holes.map((h, k) => enclosing(h, `${field}.holes[${k}]`)),
    };
  });
  return { areas, gap, min };
}
