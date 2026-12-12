// What a bill leaves out of the approved quantity. A group (a system, a
// colour filed under one, a counted text or a --rows row) the caller names
// with --outside, or a --rows row with a reason in its `outside` column, is
// written in the bill with its metres and its reason, in no floor's total,
// not in the set's and not in the building's: an owner prices from those.
//
// The tool does not decide what is approved. A group whose own name, as the
// caller gave it, says it is outside is refused until the caller says which
// it is, --outside or --in-total: the words only raise the question. A
// legend's caption is the sheet's own name for its pipe and is not read so.
//
// --outside is for lines nothing on the sheet vouches for. A system the
// sheet's legend names is not one, however short it is or whatever name a
// --system or an --assign gave its line, so it is refused (legendTakes).

import type { CommandInput } from '../cli/table.ts';
import { usage } from '../errors.ts';
import { captionName, list, selectorParts } from './common.ts';

type Json = Record<string, unknown>;
const MAX_TEXT = 200;

const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const rows = (doc: unknown, key: string): Json[] => {
  const v = doc && typeof doc === 'object' ? (doc as Json)[key] : null;
  return Array.isArray(v)
    ? v.filter((r): r is Json => !!r && typeof r === 'object')
    : [];
};

/** Names compared without case or extra spaces. */
export const outsideKey = (name: string): string =>
  name.trim().toLowerCase().replace(/\s+/g, ' ');

const word = (source: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\d])(?:${source})(?![\\p{L}\\d])`, 'iu');

/**
 * Words by which a name says its group is outside the approved quantity, in
 * English, Hebrew, Russian and Arabic [default]; --in-total takes a name
 * they read wrongly, and --outside one they do not read.
 */
const SAYS_OUTSIDE = [
  word(
    'un ?(?:approved|verified|confirmed)|not (?:yet )?(?:been )?(?:approved|verified|confirmed)|(?:not in|outside(?: of)?|out of|excluded from) (?:the |any |our )?(?:approved|verified|confirmed|agreed|contract|scope|bill|totals?|quantity|quantities)|background|(?:reference|information) only|not pipes?',
  ),
  word(
    '[הו]?רקע|מחוץ ל(?:כל )?(?:ה)?(?:כמות|כמויות|כתב הכמויות|סיכום|סה"כ|היקף|חוזה)|(?:לא|טרם) (?:מאומת|מאושר|אושר|אומת)(?:ים|ות|ת|ה|ו)?|לעיון בלבד|לא צנרת',
  ),
  word(
    'не (?:подтвержд|утвержд|провер|согласов)\\p{L}*|вне (?:утвержд\\p{L}*|объ[её]м\\p{L}*|сметы|договора)|фон|фонов\\p{L}*',
  ),
  word('غير (?:معتمد|مؤكد|موافق)\\p{L}*|خارج (?:الكمية|النطاق|العقد)|خلفية'),
];

/** Whether a name says, in words, that its group is outside the approved quantity. */
export function saysOutside(name: string): boolean {
  const t = name.replace(/[_\-‐-―]+/g, ' ').replace(/\s+/g, ' ');
  return SAYS_OUTSIDE.some((w) => w.test(t));
}

/** A yes or a no where a reason belongs. */
const NO_REASON =
  /^(yes|no|y|n|x|v|true|false|\d+|[-–—]|[✓✔]|כן|לא|да|нет|نعم|لا)$/iu;

/** The `outside` cell of a --rows row: its reason, or null when empty. */
export function rowOutside(
  value: string | undefined,
  line: number,
): string | null {
  const reason = (value ?? '').trim();
  if (!reason) return null;
  if (NO_REASON.test(reason) || reason.length > MAX_TEXT)
    throw usage(
      `Row ${line} of the --rows file has outside = ${reason.slice(0, 40)}: give the reason it is outside the approved quantity, in words, or leave the cell empty for a row in the totals.`,
    );
  return reason;
}

/**
 * The lines a summary's legend names: its rows, one its --legend box cut
 * off, and one of a legend on another sheet left to a --system.
 */
const legendLines = (doc: Json): Array<{ caption: string; line: string }> => {
  const named = doc.named_systems as Json | null | undefined;
  return [
    ...rows(doc, 'legend').map((r) => ({
      caption: r.text,
      line: `${text(r.layer)}@${text(r.color)}`,
    })),
    ...rows(doc, 'legend_left_out').map((r) => ({
      caption: r.text,
      line: r.selector,
    })),
    ...rows(named?.legend_from, 'matched')
      .filter((m) => m.left_to_flag === true)
      .map((m) => ({ caption: m.system, line: m.selector })),
  ]
    .map((l) => ({
      caption: captionName(text(l.caption)).replace(/\s+/g, ' ').trim(),
      line: text(l.line),
    }))
    .filter((l) => l.caption && l.line);
};

/** The captions a summary's legend gives, as rows name their systems. */
export const legendCaptions = (doc: Json): string[] =>
  legendLines(doc).map((l) => l.caption);

/** A selector's layers, joined by +; a layer's own name may hold one. */
const joined = (selector: string): string[] => {
  const parts = selector.split('+');
  return parts.flatMap((_, i) =>
    parts.slice(i).map((_, n) => parts.slice(i, i + n + 1).join('+')),
  );
};

/** How a selector takes a line: wholly, by a line style of it, or not. */
function takesLine(selector: string, line: string): 'all' | 'style' | null {
  const of = selectorParts(line);
  if (!selector.toLowerCase().includes(of.layer.toLowerCase())) return null;
  let how: 'style' | null = null;
  for (const part of joined(selector)) {
    const p = selectorParts(part);
    const differ = (a: unknown, b: unknown) =>
      a !== null && b !== null && a !== b;
    // `dashed` is any pattern of dashes.
    const dashed = (d: string | null): string | null =>
      p.dash === 'dashed' || of.dash === 'dashed'
        ? (d?.replace(/^\d.*/, 'dashed') ?? null)
        : d;
    if (
      p.layer.toLowerCase() !== of.layer.toLowerCase() ||
      differ(p.color, of.color) ||
      differ(p.width, of.width) ||
      differ(dashed(p.dash), dashed(of.dash))
    )
      continue;
    if (p.width === null && p.dash === null) return 'all';
    how = 'style';
  }
  return how;
}

/**
 * The legend's caption for the line a selector takes on a summary's sheet,
 * or null when its legend names no such line. A row is saved by its layer
 * and colour alone: where more systems take one line by its styles than the
 * legend has rows for it, which of them the legend names is not known, and
 * none is taken as named.
 */
export function legendTakes(doc: Json, selector: string): string | null {
  const lines = legendLines(doc);
  const captions = lines
    .filter(({ line }) => {
      const how = takesLine(selector, line);
      if (how !== 'style') return how !== null;
      const takers = rows(doc, 'systems').filter(
        (y) => takesLine(text(y.selector), line) !== null,
      );
      return takers.length <= lines.filter((l) => l.line === line).length;
    })
    .map((l) => l.caption);
  return captions.length ? [...new Set(captions)].join(' / ') : null;
}

/** What the bill adds up, by the names --outside and --in-total take. */
export interface GroupNames {
  /** Systems, counted texts and --rows descriptions, in the bill's order. */
  names: readonly string[];
  /** The colours and layers filed under a system, by the key that files them. */
  keys: readonly string[];
  /** Whether a name is of pipe in no system, so in no total already. */
  unassigned: (name: string) => boolean;
  /**
   * The systems the legend names, by outsideKey of each name or filing key
   * that takes one: the legend's name for it.
   */
  legend: ReadonlyMap<string, string>;
}

export interface Outside {
  /**
   * Why a group is outside the approved quantity, or null when it is in it.
   * A colour or layer named by its own key goes before its system.
   */
  reasonOf: (name: string, key?: string | null) => string | null;
  /** Whether the caller named the group either way. */
  said: (name: string, key?: string | null) => boolean;
}

/** --outside '<group>=<reason>' and --in-total '<group>', each naming a group of the bill. */
export function readOutside(input: CommandInput, groups: GroupNames): Outside {
  const all = [...new Set([...groups.names, ...groups.keys])];
  const known = new Set(all.map(outsideKey));
  const check = (flag: string, name: string) => {
    if (known.has(outsideKey(name))) return;
    if (groups.unassigned(name))
      throw usage(
        `${flag} '${name}' is unassigned, so it is in no total already: leave the flag out. The Unassigned sheet and the answer give its metres.`,
      );
    throw usage(
      `${flag} '${name}' names no group of the bill. The groups are: ${all.slice(0, 20).join(', ')}${all.length > 20 ? ` and ${all.length - 20} more` : ''}. Name one as the bill's description writes it, or a colour or layer as --assign does.`,
    );
  };
  const outside = new Map<string, string>();
  const named: string[] = [];
  for (const value of list(input.values, 'outside')) {
    // A name may hold an equals sign: the longest one the bill has.
    const cuts = [...value.matchAll(/=/g)].map((m) => m.index).reverse();
    const at =
      cuts.find((i) => known.has(outsideKey(value.slice(0, i)))) ??
      cuts.at(-1) ??
      -1;
    const name = at < 0 ? '' : value.slice(0, at).trim();
    const reason = at < 0 ? '' : value.slice(at + 1).trim();
    if (!name || !reason || reason.length > MAX_TEXT)
      throw usage(
        "--outside takes a group and the reason it is outside the approved quantity: --outside '<system>=<reason>', or a colour or layer as --assign files it.",
      );
    check('--outside', name);
    if (outside.has(outsideKey(name)))
      throw usage(
        `--outside names '${name}' twice. Give one reason for the group.`,
      );
    outside.set(outsideKey(name), reason);
    if (groups.legend.has(outsideKey(name))) named.push(name);
  }
  const inTotal = new Set<string>();
  for (const value of list(input.values, 'in-total')) {
    const name = value.trim();
    check('--in-total', name);
    if (outside.has(outsideKey(name)))
      throw usage(
        `'${name}' is given to both --outside and --in-total. Say which it is.`,
      );
    inTotal.add(outsideKey(name));
  }
  refuseLegend(named, groups.legend);
  return {
    reasonOf: (name, key) => {
      const k = key ? outsideKey(key) : null;
      if (k !== null && outside.has(k)) return outside.get(k) as string;
      if (k !== null && inTotal.has(k)) return null;
      return outside.get(outsideKey(name)) ?? null;
    },
    said: (name, key) =>
      [name, key ?? name].some(
        (n) => outside.has(outsideKey(n)) || inTotal.has(outsideKey(n)),
      ),
  };
}

/** Refuses --outside of systems the sheet's legend names. */
function refuseLegend(
  named: readonly string[],
  legend: ReadonlyMap<string, string>,
): void {
  if (!named.length) return;
  const one = named.length === 1;
  const renamed = named.some(
    (name) =>
      outsideKey(legend.get(outsideKey(name)) as string) !== outsideKey(name),
  );
  const shown = named
    .slice(0, 10)
    .map((name) => {
      const system = legend.get(outsideKey(name)) as string;
      return outsideKey(system) === outsideKey(name)
        ? `'${name}'`
        : `'${name}' (${system} in the legend)`;
    })
    .join(', ');
  // A name that says it is outside is refused without a flag too.
  const asked = named.filter(saysOutside);
  const next = asked.length
    ? `Give ${asked.map((n) => `--in-total '${n}'`).join(' ')} instead${asked.length < named.length ? ', and leave the flag out for the others' : ''}`
    : 'Leave the flag out';
  throw usage(
    `--outside ${shown}${named.length > 10 ? ` and ${named.length - 10} more` : ''}: the legend names ${one ? 'this system' : 'these systems'}, and --outside is only for unverified or background lines. ${next}: the metres stay in the totals. If you doubt them, say so in the answer, with the metres.${renamed ? ' A line the legend does not draw can be outside under a --system or --assign name of its own.' : ''}`,
  );
}

/**
 * Refuses groups whose given name says they are outside while nothing says
 * which they are: added up unasked, they would be priced as approved.
 */
export function refuseUnsaid(
  groups: ReadonlyArray<{ name: string; quantity: string }>,
): void {
  const [first] = groups;
  if (!first) return;
  const shown = groups
    .slice(0, 10)
    .map((g) => `'${g.name}' (${g.quantity})`)
    .join(', ');
  throw usage(
    `${shown}${groups.length > 10 ? ` and ${groups.length - 10} more` : ''}: ${groups.length === 1 ? 'the name says it is' : 'the names say they are'} outside the approved quantity, and the bill would add ${groups.length === 1 ? 'it' : 'them'} to its totals. Say which: --outside '${first.name}=<reason>' gives it a subtotal of its own, in no total; --in-total '${first.name}' adds it up.`,
  );
}
