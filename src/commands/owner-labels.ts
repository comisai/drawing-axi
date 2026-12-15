// Display words only. A colour name never decides which lines to measure,
// file together or ask about.
import { colorHex, parseColor } from '../drawing/model.ts';
import { usage } from '../errors.ts';
import { visibleString } from '../output/text.ts';
import { NO_LAYER, selectorParts } from './common.ts';

export const COLOUR_WITHIN = 128;
const MAX_KEYS = 64;
const MAX_SWATCHES = 64;
// XML 1.0 excludes these code points even in escaped element text.
const INVALID_XML = /[\ufffe\uffff]/u;
type Palette = ReadonlyMap<string, readonly number[]>;
const PALETTE: Palette = new Map([
  ['black', [0x000000]],
  ['red', [0xff0000]],
  ['dark-red', [0x8b0000]],
  ['magenta', [0xff00ff]],
  ['cyan', [0x00ffff]],
  ['blue', [0x0000ff]],
  ['green', [0x008000, 0x00ff00]],
  ['yellow', [0xffff00]],
  ['white', [0xffffff]],
  ['grey', [0x808080, 0x404040, 0xc0c0c0]],
  ['orange', [0xff8000]],
  ['brown', [0x8b4513]],
  ['purple', [0x800080]],
  ['pink', [0xffc0cb]],
]);

export function colourWithinOf(raw: string | undefined): number {
  if (raw === undefined) return COLOUR_WITHIN;
  if (!/^\d+(\.\d+)?$/.test(raw.trim()) || Number(raw) > 442)
    throw usage(
      '--colour-within takes an RGB distance from 0 to 442, default 128. Use 0 for exact swatches only.',
    );
  return Number(raw);
}

// Compare squared distances in 8-bit RGB. The first key wins ties.
function nearest(colour: number, palette: Palette, within: number) {
  let best = Number.POSITIVE_INFINITY;
  let key: string | null = null;
  for (const [name, swatches] of palette) {
    for (const rgb of swatches) {
      const distance =
        ((colour >> 16) - (rgb >> 16)) ** 2 +
        (((colour >> 8) & 255) - ((rgb >> 8) & 255)) ** 2 +
        ((colour & 255) - (rgb & 255)) ** 2;
      if (distance < best) {
        key = name;
        best = distance;
      }
    }
  }
  return best <= within ** 2 ? key : null;
}

export interface OwnerLabels {
  palette: Palette;
  colours: ReadonlyMap<string, string>;
  layers: ReadonlyMap<string, string>;
  word: (key: string) => string;
  prose: (text: string) => string;
}

export function colourNames(owner?: OwnerLabels) {
  return Object.fromEntries(
    [...(owner?.palette ?? PALETTE).keys()].map((key) => [
      key,
      owner?.colours.get(key) ?? key,
    ]),
  );
}

export function ownerLabels(doc: Record<string, unknown>): OwnerLabels {
  const invalid = () =>
    usage(
      '--owner-labels takes colours, layers and words as maps of non-empty strings up to 160 characters. Give at most 128 words and 1000 layers. Use palette keys for colours.',
    );
  if (
    !Object.keys(doc).length ||
    Object.keys(doc).some(
      (k) => !['colours', 'layers', 'words', 'palette'].includes(k),
    )
  )
    throw invalid();
  const entriesOf = (name: string, max: number) => {
    const value = doc[name] === undefined ? {} : doc[name];
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw invalid();
    const entries = Object.entries(value);
    if (entries.length > max) throw invalid();
    return entries;
  };
  const read = (name: string, max: number) => {
    const map = new Map<string, string>();
    for (const [k, v] of entriesOf(name, max)) {
      if (
        !k.trim() ||
        k.length > 160 ||
        INVALID_XML.test(k) ||
        typeof v !== 'string' ||
        !v.trim() ||
        INVALID_XML.test(v) ||
        v.length > 160
      )
        throw invalid();
      map.set(k, visibleString(v.trim()));
    }
    return map;
  };
  const palette = new Map(PALETTE);
  const invalidPalette = () =>
    usage(
      `--owner-labels palette takes up to ${MAX_KEYS} keys including defaults. Give each key one #rrggbb string or an array of 1 to ${MAX_SWATCHES} such strings.`,
    );
  for (const [key, value] of entriesOf('palette', MAX_KEYS)) {
    const swatches = Array.isArray(value) ? value : [value];
    if (
      !key ||
      key !== key.trim() ||
      key.length > 160 ||
      INVALID_XML.test(key) ||
      visibleString(key) !== key ||
      !swatches.length ||
      swatches.length > MAX_SWATCHES
    )
      throw invalidPalette();
    palette.set(
      key,
      swatches.map((s) => {
        if (typeof s !== 'string' || !/^#[0-9a-f]{6}$/i.test(s))
          throw invalidPalette();
        return Number.parseInt(s.slice(1), 16);
      }),
    );
  }
  if (palette.size > MAX_KEYS) throw invalidPalette();
  const colours = read('colours', MAX_KEYS);
  for (const key of colours.keys()) if (!palette.has(key)) throw invalid();
  const layers = read('layers', 1000);
  const words = read('words', 128);
  const word = (key: string) => words.get(key) ?? key;
  // Saved summaries contain prose such as "20 mm on paper". Replace
  // literal phrases once, longest first, never inside a longer word or flag.
  const phrases = [...words.keys()]
    .sort((a, b) => b.length - a.length)
    .map((key) => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = phrases.length
    ? new RegExp(
        `(?<![\\p{L}\\p{N}_])(?:(?<!-)|(?=--))(?:${phrases.join('|')})(?![\\p{L}\\p{N}_-])`,
        'gu',
      )
    : null;
  // Quoted arguments in a saved instruction must still name exactly
  // what the sheet says, even when a name contains a translatable word.
  const prose = (text: string) =>
    pattern
      ? text
          .slice(0, 32767)
          .split(/((?<![\p{L}\p{N}])(?:'[^'\n]*'|"[^"\n]*"))/gu)
          .map((piece, i) => (i % 2 ? piece : piece.replace(pattern, word)))
          .join('')
      : text;
  return { palette, colours, layers, word, prose };
}

export interface ColourDisplay {
  owner?: OwnerLabels | undefined;
  colourWithin: number;
}

export function selectorFields(
  { selector, layer: literal }: SelectorRef,
  { owner, colourWithin }: ColourDisplay,
) {
  // A saved layer name may itself end in a style word such as "solid".
  const layerOnly = selector === literal;
  const parts = layerOnly
    ? { layer: selector, color: null }
    : selectorParts(selector);
  const bare =
    !layerOnly && parts.layer.startsWith('#') ? parseColor(parts.layer) : null;
  const colour = parts.color ?? bare;
  const hex = colour === null ? null : colorHex(colour);
  const layer =
    !parts.layer ||
    parts.layer === NO_LAYER ||
    (bare !== null && parts.color === null)
      ? null
      : parts.layer;
  const colour_key =
    colour === null
      ? null
      : nearest(colour, owner?.palette ?? PALETTE, colourWithin);
  const colour_name =
    owner && colour_key ? (owner.colours.get(colour_key) ?? colour_key) : null;
  const purpose = owner && layer ? (owner.layers.get(layer) ?? layer) : null;
  return {
    selector,
    layer,
    hex,
    colour_key,
    colour_name,
    purpose,
    owner_label: owner
      ? colour_name && purpose
        ? `${colour_name} (${purpose})`
        : (colour_name ?? purpose ?? hex)
      : null,
  };
}

export interface SelectorRef {
  selector: string;
  layer?: string | undefined;
}

// Layer names can contain '+'. Use the boundaries resolved on the sheet.
// Older summaries only let us split after a complete colour selector.
export function selectorRefs(
  selector: string,
  {
    system,
    layer,
    parts: saved,
  }: { system?: boolean; layer?: string; parts?: unknown } = {},
): SelectorRef[] {
  if (!system || !selector.includes('+')) return [{ selector, layer }];
  if (
    Array.isArray(saved) &&
    saved.every(
      (p) =>
        typeof p?.selector === 'string' &&
        p.selector.trim() &&
        typeof p.layer === 'string',
    ) &&
    saved.map((p) => p.selector).join('+') === selector
  )
    return saved.map((p) => ({ selector: p.selector.trim(), layer: p.layer }));
  const parts = selector.split('+');
  const selectors = [];
  let first = 0;
  for (const [i, part] of parts.entries()) {
    if (i < parts.length - 1 && selectorParts(part).color === null) continue;
    const item = parts.slice(first, i + 1).join('+');
    selectors.push({ selector: item.trim() });
    first = i + 1;
  }
  return selectors;
}

export function rowSelectors(row: Record<string, unknown>) {
  return selectorRefs(typeof row.selector === 'string' ? row.selector : '', {
    system: !!row.asked_as,
    layer: typeof row.layer === 'string' ? row.layer : '',
    parts: row.selector_parts,
  });
}

export type AskSelector = {
  code: string;
  from?: {
    table:
      | 'unassigned'
      | 'not_pipe'
      | 'unassigned_labelled'
      | 'legend_filed'
      | 'resembled'
      | 'excluded_runs'
      | 'confirmed';
    index: number;
  };
  answer_row: number | null;
} & ReturnType<typeof selectorFields>;
