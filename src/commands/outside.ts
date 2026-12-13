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
// --outside is for lines nothing on the sheet vouches for. A legend system
// needs --outside-legend, with the bill's scope, its own scope and evidence.

import type { CommandInput } from '../cli/table.ts';
import { LEGEND_CODE } from '../drawing/legend.ts';
import { colorHex } from '../drawing/model.ts';
import { usage } from '../errors.ts';
import { captionName, list, selectorParts, str } from './common.ts';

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
const legendLines = (
  doc: Json,
  allMatches = false,
): Array<{ caption: string; line: string; scopeCaption: string }> => {
  const named = doc.named_systems as Json | null | undefined;
  const cut = allMatches ? rows(named, 'legend_rows_outside_box') : [];
  const cutSelectors = new Set(cut.map((r) => r.selector));
  return [
    ...rows(doc, 'legend').map((r) => ({
      caption: r.text,
      scopeCaption: r.scope_caption,
      line: `${text(r.layer)}@${text(r.color)}`,
    })),
    ...cut.map((r) => ({
      caption: r.text,
      line: r.selector,
      scopeCaption: r.scope_caption,
    })),
    ...rows(doc, 'legend_left_out')
      .filter((r) => !cutSelectors.has(r.selector))
      .flatMap((r) =>
        // Older summaries join cut rows on a line and mark any they omit.
        (allMatches ? text(r.text).split(' / ') : [r.text]).map((caption) => ({
          caption,
          line: r.selector,
          scopeCaption: null,
        })),
      ),
    ...rows(named?.legend_from, 'matched')
      .filter((m) => allMatches || m.left_to_flag === true)
      .map((m) => ({
        caption: m.system,
        line: m.selector,
        scopeCaption: null,
      })),
  ]
    .map((l) => ({
      caption: captionName(text(l.caption)).replace(/\s+/g, ' ').trim(),
      line: text(l.line),
      scopeCaption: captionName(text(l.scopeCaption))
        .replace(/\s+/g, ' ')
        .trim(),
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
  return legendCaptionsTaken(doc, selector).join(' / ') || null;
}

export function legendCaptionsTaken(doc: Json, selector: string): string[] {
  return [...new Set(legendLinesTaken(doc, selector).map((l) => l.caption))];
}

/** The captions and colours a saved selector takes. */
export function legendLinesTaken(
  doc: Json,
  selector: string,
  byColor = false,
): Array<{ caption: string; color: number | null; scopeCaption: string }> {
  const lines = legendLines(doc, byColor).map(
    ({ caption, line, scopeCaption }) => ({
      caption,
      line,
      scopeCaption,
      color: selectorParts(line).color,
    }),
  );
  const taken = lines.filter(({ line }) => {
    const how = takesLine(selector, line);
    if (how !== 'style') return how !== null;
    const takers = rows(doc, 'systems').filter(
      (y) => takesLine(text(y.selector), line) !== null,
    );
    return takers.length <= lines.filter((l) => l.line === line).length;
  });
  if (!byColor) return taken;
  // A caption follows the colour even if --system used another layer or
  // style. Where a selector names only a layer, use the legend lines it takes.
  const colors = new Set([
    ...joined(selector).map((part) => selectorParts(part).color),
    ...taken.map(({ color }) => color),
  ]);
  const direct = new Set(taken);
  return lines.filter(
    (l) => direct.has(l) || (l.color !== null && colors.has(l.color)),
  );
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
  lines: ReadonlyArray<{
    system: string;
    filed: string | null;
    length: number;
    once: number;
  }>;
  legendEvidence: ReadonlyMap<
    string,
    {
      captions: ReadonlySet<string>;
      quotes: ReadonlySet<string>;
      colors: ReadonlySet<number>;
    }
  >;
  summaries: readonly Json[];
}

export interface LegendOverride {
  system: string;
  bill_scope: string;
  scope: string;
  colors: string[];
  captions: string[];
  evidence: string;
  reason: string;
}

export interface Outside {
  /**
   * Why a group is outside the approved quantity, or null when it is in it.
   * A colour or layer named by its own key goes before its system.
   */
  reasonOf: (name: string, key?: string | null) => string | null;
  /** A reasoned scope exclusion applies only to measured system rows. */
  legendOverrides: ReadonlyMap<string, LegendOverride>;
  /** Whether the caller named the group either way. */
  said: (name: string, key?: string | null) => boolean;
}

/** Split an outside specification at the end of the longest known name. */
export function outsideEntry(
  value: string,
  known: ReadonlySet<string>,
): { name: string; reason: string } {
  const cuts = [...value.matchAll(/=/g)].map((m) => m.index).reverse();
  const at =
    cuts.find((i) => known.has(outsideKey(value.slice(0, i)))) ??
    cuts.at(-1) ??
    -1;
  return at < 0
    ? { name: '', reason: '' }
    : { name: value.slice(0, at).trim(), reason: value.slice(at + 1).trim() };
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
  let values = list(input.values, 'outside');
  if (input.values.again && values.length) {
    const added = input.tokens.filter(
      (t) => t.kind === 'option' && t.name === 'outside',
    ).length;
    const split = values.length - added;
    const key = (s: string) => outsideKey(outsideEntry(s, known).name);
    const replaced = new Set(values.slice(split).map(key));
    values = values.filter((s, i) => i >= split || !replaced.has(key(s)));
    input.values.outside = values;
  }
  for (const value of values) {
    // A name may hold an equals sign: the longest one the bill has.
    const { name, reason } = outsideEntry(value, known);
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
  const confirmed = new Set(list(input.values, 'confirm').map(outsideKey));
  const legendOverrides = readLegendOverrides(
    input,
    groups,
    (key) => outside.has(key) || inTotal.has(key) || confirmed.has(key),
  );
  return {
    legendOverrides,
    reasonOf: (name, key) => {
      const k = key ? outsideKey(key) : null;
      if (k !== null && outside.has(k)) return outside.get(k) as string;
      if (k !== null && inTotal.has(k)) return null;
      return outside.get(outsideKey(name)) ?? null;
    },
    said: (name, key) =>
      legendOverrides.has(outsideKey(name)) ||
      [name, key ?? name].some(
        (n) => outside.has(outsideKey(n)) || inTotal.has(outsideKey(n)),
      ),
  };
}

// Compare scope as whole words without interpreting any trade name.
const phrase = (value: string): string =>
  (
    value
      .normalize('NFKC')
      .toLowerCase()
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
  ).join(' ');
const HEBREW_WORD = /^[א-ת]+$/u;
const HEBREW_PREFIX = /^[והבלמשכ]/u;

function hasPhrase(value: string, part: string): boolean {
  if (!part) return false;
  const normalized = phrase(value);
  if (` ${normalized} `.includes(` ${part} `)) return true;
  if (!/[א-ת]/u.test(part)) return false;
  const words = normalized.split(' ');
  const wanted = part.split(' ');
  return words.some((_, i) =>
    wanted.every((word, j) => {
      const shown = words[i + j] ?? '';
      if (shown === word) return true;
      if (!HEBREW_WORD.test(shown) || !HEBREW_WORD.test(word)) return false;
      const fits = (stem: string) =>
        stem === word ||
        (stem.length >= 3 &&
          stem.length === word.length - 1 &&
          word.startsWith(stem));
      return fits(shown) || (HEBREW_PREFIX.test(shown) && fits(shown.slice(1)));
    }),
  );
}

const compactCode = (code: string): string =>
  code.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
const codeStem = (code: string): string =>
  compactCode(code.replace(/[._/-]?\d+$/u, ''));

function captionsFitScope(captions: readonly string[], scope: string): boolean {
  const anchors = captions.filter((c) => hasPhrase(c, scope));
  const codes = new Set(
    anchors.flatMap((c) => {
      const [code = '', ...words] = c.split(/\s+/);
      return LEGEND_CODE.test(code) && hasPhrase(words.join(' '), scope)
        ? [compactCode(code), codeStem(code)]
        : [];
    }),
  );
  return (
    anchors.length > 0 &&
    captions.every((caption) => {
      if (hasPhrase(caption, scope)) return true;
      const [code = '', ...words] = caption.split(/\s+/);
      if (!LEGEND_CODE.test(code)) return false;
      const known = codes.has(compactCode(code)) || codes.has(codeStem(code));
      const structured = /\p{N}|[._/-][\p{Lu}]/u.test(code);
      if (!known && !structured) return false;
      const zone = phrase(words.join(' '));
      return !words.length || anchors.some((anchor) => hasPhrase(anchor, zone));
    })
  );
}

const vagueScope =
  /^(?:other|another|different)(?: trade| scope)?$|^(?:outside|out of scope|not applicable|n a|unknown|unspecified|none|tbd|background|reference only|unverified|exclude|excluded)$/;
const namedScope = (scope: string): boolean => {
  const key = phrase(scope);
  return (
    scope.length <= MAX_TEXT &&
    /\p{L}/u.test(key) &&
    !vagueScope.test(key) &&
    !NO_REASON.test(key)
  );
};

/** The caller states the scope, and the summary supplies the quoted evidence. */
function readLegendOverrides(
  input: CommandInput,
  groups: GroupNames,
  alreadySaid: (key: string) => boolean,
): Map<string, LegendOverride> {
  const requested = list(input.values, 'outside-legend');
  const billScope = (str(input.values, 'bill-scope') ?? '').trim();
  const overrides = new Map<string, LegendOverride>();
  if (!requested.length) {
    if (str(input.values, 'bill-scope') !== undefined)
      throw usage('--bill-scope goes with --outside-legend.');
    return overrides;
  }
  if (!namedScope(billScope))
    throw usage(
      '--outside-legend needs --bill-scope with the name of the trade or scope this bill covers.',
    );

  const billKey = phrase(billScope);
  const systems = new Map<string, { name: string; keys: Set<string> }>();
  for (const line of groups.lines) {
    if (!(line.length > 0 || line.once > 0)) continue;
    const key = outsideKey(line.system);
    const group = systems.get(key) ?? {
      name: line.system,
      keys: new Set<string>(),
    };
    if (line.filed) group.keys.add(outsideKey(line.filed));
    systems.set(key, group);
  }
  for (const value of requested) {
    const bar = value.indexOf('|');
    const at = value.lastIndexOf('=', bar);
    const key = outsideKey(value.slice(0, at));
    const scope = value.slice(at + 1, bar).trim();
    const found = /^(legend|note):\s*(.+)$/is.exec(value.slice(bar + 1).trim());
    const quote = found?.[2]?.trim() ?? '';
    if (
      bar < 0 ||
      at < 1 ||
      !namedScope(scope) ||
      !found ||
      !quote ||
      quote.length > MAX_TEXT ||
      !/\p{L}|\p{N}/u.test(quote) ||
      NO_REASON.test(quote) ||
      vagueScope.test(phrase(quote))
    )
      throw usage(
        "--outside-legend takes '<system>=<other scope>|legend: <caption>' or '<system>=<other scope>|note: <quote>'. Name the other scope and give specific drawing evidence.",
      );

    const system = systems.get(key);
    const legendName = groups.legend.get(key);
    if (!system || !legendName)
      throw usage(
        '--outside-legend must name a measured legend system as it appears in the bill.',
      );
    if (overrides.has(key))
      throw usage(
        '--outside-legend names a system twice. Give one reason for each system.',
      );
    if ([key, ...system.keys].some(alreadySaid))
      throw usage(
        'A system or its filing key is given both --outside-legend and --outside, --in-total or --confirm.',
      );

    const known = groups.legendEvidence.get(key);
    const colors = [...(known?.colors ?? [])].map(colorHex);
    const captions = [...(known?.captions ?? [legendName])];
    const scopeKey = phrase(scope);
    if (
      hasPhrase(scope, billKey) ||
      [system.name, ...captions].some((c) => hasPhrase(c, billKey))
    )
      throw usage(
        '--outside-legend cannot exclude a system in the bill’s own scope.',
      );
    if (
      new Set(captions.map(outsideKey)).size > 1 &&
      (colors.length !== 1 || !captionsFitScope(captions, scopeKey))
    )
      throw usage(
        '--outside-legend needs one legend colour and every legend caption must name the other scope or be a compatible drawing code. Use separate bill names for lines from different legend colours.',
      );
    if (!hasPhrase(quote, scopeKey))
      throw usage(
        '--outside-legend evidence must name the other scope as it is written in the legend caption or drawing note.',
      );

    const source = found[1]?.toLowerCase();
    const quoteKey = phrase(quote);
    const drawn = [...(known?.quotes ?? []), ...captions];
    const backed =
      source === 'legend'
        ? drawn.some((c) => outsideKey(c) === outsideKey(quote))
        : [system.name, ...drawn].some((name) =>
            hasPhrase(quote, phrase(name)),
          ) &&
          groups.summaries.some((doc) =>
            rows(doc, 'notes').some((n) =>
              ` ${phrase(text(n.text))} `.includes(` ${quoteKey} `),
            ),
          );
    if (!backed)
      throw usage(
        'Quote the system’s caption from the legend or a saved drawing note that names the system and the other scope.',
      );

    const evidence = `${source}: ${quote}`;
    const legend = [...colors, ...captions].join(' / ');
    overrides.set(key, {
      system: system.name,
      bill_scope: billScope,
      scope,
      colors,
      captions,
      evidence,
      reason: `${scope}, outside ${billScope} (${evidence}). Legend ${legend}`,
    });
  }
  return overrides;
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
  // Put the example first so long names cannot push it past the output limit.
  const override =
    "Use --bill-scope '<scope>' --outside-legend '<system>=<other scope>|legend: <caption>' only if the drawing shows that the system belongs to another trade or scope.";
  throw usage(
    `${override} --outside ${shown}${named.length > 10 ? ` and ${named.length - 10} more` : ''}: the legend names ${one ? 'this system' : 'these systems'}, and --outside is only for unverified or background lines. ${next}: the metres stay in the totals. If you doubt them, say so in the answer, with the metres.${renamed ? ' A line the legend does not draw can be outside under a --system or --assign name of its own.' : ''}`,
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
