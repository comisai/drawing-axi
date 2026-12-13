// Display words only. A colour name never decides which lines to measure,
// file together or ask about.
import { usage } from '../errors.ts';
import { visibleString } from '../output/text.ts';
import { NO_LAYER } from './common.ts';

// Squared distance in 8-bit RGB, first swatch wins ties. Both common
// greens share one name.
const PALETTE = [
  ['black', 0x000000],
  ['red', 0xff0000],
  ['dark-red', 0x8b0000],
  ['magenta', 0xff00ff],
  ['cyan', 0x00ffff],
  ['blue', 0x0000ff],
  ['green', 0x008000],
  ['green', 0x00ff00],
  ['yellow', 0xffff00],
  ['white', 0xffffff],
  ['grey', 0x808080],
] as const;

function nearest(hex: string): string {
  const colour = Number.parseInt(hex.slice(1), 16);
  let best = Number.POSITIVE_INFINITY;
  let key = '';
  for (const [name, rgb] of PALETTE) {
    const distance =
      ((colour >> 16) - (rgb >> 16)) ** 2 +
      (((colour >> 8) & 255) - ((rgb >> 8) & 255)) ** 2 +
      ((colour & 255) - (rgb & 255)) ** 2;
    if (distance < best) {
      key = name;
      best = distance;
    }
  }
  return key;
}

export interface OwnerLabels {
  colours: ReadonlyMap<string, string>;
  layers: ReadonlyMap<string, string>;
  word: (key: string) => string;
  prose: (text: string) => string;
}

export function ownerLabels(doc: Record<string, unknown>): OwnerLabels {
  const invalid = () =>
    usage(
      '--owner-labels takes a JSON object with colours, layers and words as maps of non-empty strings up to 160 characters. Give at most 128 words and 1000 layers.',
    );
  if (
    !Object.keys(doc).length ||
    Object.keys(doc).some((k) => !['colours', 'layers', 'words'].includes(k))
  )
    throw invalid();
  const read = (name: string, max: number) => {
    const value = doc[name] === undefined ? {} : doc[name];
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw invalid();
    const entries = Object.entries(value);
    if (entries.length > max) throw invalid();
    const map = new Map<string, string>();
    for (const [k, v] of entries) {
      if (
        !k.trim() ||
        k.length > 160 ||
        typeof v !== 'string' ||
        !v.trim() ||
        v.length > 160
      )
        throw invalid();
      map.set(k, visibleString(v.trim()));
    }
    return map;
  };
  const colours = read('colours', PALETTE.length);
  for (const key of colours.keys())
    if (!PALETTE.some(([name]) => key === name)) throw invalid();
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
        `(?<![\\p{L}\\p{N}_])(?:${phrases.join('|')})(?![\\p{L}\\p{N}_-])`,
        'gu',
      )
    : null;
  const prose = (text: string) =>
    pattern ? text.slice(0, 32767).replace(pattern, word) : text;
  return { colours, layers, word, prose };
}

export function selectorFields(selector: string, labels?: OwnerLabels) {
  const at = selector.lastIndexOf('@#');
  const hex =
    /^#[0-9a-f]{6}(?=\s|$)/i.exec(selector.slice(at + 1))?.[0].toLowerCase() ??
    null;
  const name = hex ? selector.slice(0, Math.max(0, at)) : selector;
  const layer = name && name !== NO_LAYER ? name : null;
  const colour_key = hex ? nearest(hex) : null;
  const colour = colour_key && (labels?.colours.get(colour_key) ?? colour_key);
  const purpose = layer && (labels?.layers.get(layer) ?? layer);
  return {
    selector,
    layer,
    hex,
    colour_key,
    owner_label: labels
      ? colour && purpose
        ? `${colour} (${purpose})`
        : colour || purpose
      : null,
  };
}

export type AskSelector = { code: string } & ReturnType<typeof selectorFields>;
