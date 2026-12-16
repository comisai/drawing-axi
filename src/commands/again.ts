// Replay only data options. Even a well-formed seal is not authority to
// read other files, overwrite outputs, or run another command.
import type { CommandInput, CommandSpec, Values } from '../cli/table.ts';
import { AxiError, usage } from '../errors.ts';
import { list, readJson, sealedOk, str } from './common.ts';
import { outsideKey } from './outside.ts';

type Command = 'summary' | 'bill';
type Json = Record<string, unknown>;
export const reachFlags = [
  'reach',
  'reach-learn',
  'reach-labels',
  'reach-max',
  'carry-chambers',
] as const;
const allowed = {
  summary: new Set([
    'page',
    'scale',
    'pt-per-m',
    'title',
    'note',
    'units',
    'risers',
    'exclude',
    'main-view',
    'repeat-reach',
    'repeat-tolerance',
    'no-items',
    'item',
    'item-nested',
    'frames-listed',
    'item-width',
    'item-gap',
    'item-aspect',
    'item-tolerance',
    'keep-drawn-text',
    'aside',
    'bend-angle',
    'chamber-width',
    ...reachFlags,
    'size-same',
    'size-margin',
    'id-series-min',
    'storey-box',
    'storey-word',
    'sheet-floors',
    'list-layer',
    'legend',
    'key',
    'open',
    'empties',
    'legend-style-m',
    'resemble-within',
    'part-mm',
    'cut-share',
    'system',
  ]),
  bill: new Set([
    'title',
    'note',
    'assign',
    'literal-layers',
    'not-pipe',
    'tag-identity',
    'count-ids',
    'bill-scope',
    'outside-legend',
    'storeys',
    'own-title',
    'rooms',
    'no-rooms',
    'room-names',
    'lang',
    'colour-within',
    'answer-limit',
    'ask-over',
    'labelled-share',
    'label-words',
    'min-label-runs',
    'not-quantity',
    'pipe-words',
    'not-relevant',
    'kind-labels',
    'heads',
    'head-range',
    'not-symbol',
    'units',
    'preflight',
  ]),
};

// Remember how many inputs are needed, never their paths. A rerun must
// not silently lose a count, overlap fit, or external legend.
const fileFlags = {
  summary: ['legend-from'],
  bill: ['overlap', 'rows', 'counts', 'sheet', 'owner-labels', 'labels'],
};

function count(value: Values[string]) {
  return Array.isArray(value) ? value.length : value === undefined ? 0 : 1;
}

export function replayOf(
  command: Command,
  values: Values,
  outside?: CommandInput['replayedOutside'],
) {
  const flags = Object.fromEntries(
    Object.keys(values)
      .sort()
      .filter((k) => allowed[command].has(k))
      .map((k) => [k, values[k]]),
  );
  const inputs = Object.fromEntries(
    fileFlags[command]
      .filter((k) => count(values[k]))
      .map((k) => [k, count(values[k])]),
  );
  return {
    replay: {
      command,
      version: 1,
      flags,
      inputs,
      ...(outside?.length ? { outside } : {}),
    },
  };
}

function object(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// Older saves only distinguish a few caller choices from measured data.
// Never turn an inferred box or rounded scale into an override.
function summaryFlags(doc: Json): Values {
  const flags: Values = {};
  const page = String(doc.page).split(' ')[0];
  if (page && /^\d+$/.test(page)) flags.page = page;
  if (
    object(doc.main_view) &&
    doc.main_view.basis === 'given' &&
    Array.isArray(doc.main_view.box)
  )
    flags['main-view'] = doc.main_view.box.join(',');
  if (
    object(doc.sheet_floors) &&
    doc.sheet_floors.how === 'given' &&
    typeof doc.sheet_floors.text === 'string'
  )
    flags['sheet-floors'] = doc.sheet_floors.text;
  if (typeof doc.legend_given === 'string') flags.legend = doc.legend_given;
  if (object(doc.size_options))
    for (const key of reachFlags)
      if (typeof doc.size_options[key] === 'string')
        flags[key] = doc.size_options[key];
  if (typeof doc.item_nested === 'string')
    flags['item-nested'] = doc.item_nested;
  if (typeof doc.frames_listed === 'number')
    flags['frames-listed'] = String(doc.frames_listed);
  if (typeof doc.legend_style_m === 'number')
    flags['legend-style-m'] = String(doc.legend_style_m);
  // Older summaries append each open box to the ordinary exclusions.
  // Leaving it in both lists would mask its own length on the next run.
  const excluded = Array.isArray(doc.excluded)
    ? doc.excluded.filter(Array.isArray).map((b) => b.join(','))
    : [];
  if (Array.isArray(doc.open)) {
    const links: string[] = [];
    for (const item of doc.open) {
      if (
        !object(item) ||
        typeof item.name !== 'string' ||
        !Array.isArray(item.box)
      )
        throw new AxiError(
          'unsupported',
          '--again needs a saved open name and box.',
        );
      const box = item.box.join(',');
      links.push(`${item.name}=${box}`);
      const index = excluded.lastIndexOf(box);
      if (index >= 0) excluded.splice(index, 1);
    }
    if (links.length) flags.open = links;
  }
  if (excluded.length) flags.exclude = excluded;
  if (Array.isArray(doc.symbol_key)) {
    const given = doc.symbol_key.find((k) => object(k) && k.how === 'given');
    if (given && Array.isArray(given.box)) flags.key = given.box.join(',');
  }
  if (object(doc.named_systems) && Array.isArray(doc.named_systems.flags))
    flags.system = doc.named_systems.flags
      .filter(object)
      .map((f) => `${f.system}=${f.selector}`);
  return flags;
}

const named = new Set([
  'system',
  'open',
  'empties',
  'assign',
  'not-pipe',
  'outside-legend',
  'own-title',
  'storeys',
  'not-quantity',
  'not-relevant',
]);
function merge(key: string, prior: string[], added: string[]): string[] {
  const name = (s: string) => {
    if (!named.has(key)) return s;
    const at =
      key === 'open' || key === 'storeys'
        ? s.lastIndexOf('=')
        : key === 'outside-legend'
          ? s.lastIndexOf('=', s.indexOf('|'))
          : s.indexOf('=');
    return at < 0 ? s : s.slice(0, at).trim();
  };
  const keys = new Set(added.map(name));
  return [...prior.filter((s) => !keys.has(name(s))), ...added];
}

export function applyAgain(input: CommandInput, spec: CommandSpec): void {
  const file = str(input.values, 'again');
  if (file === undefined) return;
  const command = spec.name;
  if (command !== 'summary' && command !== 'bill') return;
  const doc = readJson(input, file, '--again');
  const invalid = () =>
    new AxiError('unsupported', `--again needs an unchanged ${command} save.`);
  if (!sealedOk(doc)) throw invalid();
  let previous: Json;
  if (
    doc.replay === undefined &&
    command === 'summary' &&
    typeof doc.file === 'string' &&
    Array.isArray(doc.checks)
  ) {
    previous = summaryFlags(doc);
  } else {
    const replay = doc.replay;
    if (
      !object(replay) ||
      replay.command !== command ||
      replay.version !== 1 ||
      !object(replay.flags)
    )
      throw invalid();
    if (!object(replay.inputs)) throw invalid();
    const missing = [];
    for (const [key, n] of Object.entries(replay.inputs)) {
      if (
        !fileFlags[command].includes(key) ||
        typeof n !== 'number' ||
        !Number.isSafeInteger(n) ||
        n < 1
      )
        throw invalid();
      if (count(input.values[key]) < n) missing.push(`--${key} (${n})`);
    }
    if (missing.length)
      throw usage(
        `--again needs the file inputs supplied again: ${missing.join(', ')}.`,
      );
    if (replay.outside !== undefined) {
      if (command !== 'bill' || !Array.isArray(replay.outside)) throw invalid();
      const included = new Set(list(input.values, 'in-total').map(outsideKey));
      input.replayedOutside = replay.outside
        .map((row: unknown) => {
          if (
            !object(row) ||
            typeof row.name !== 'string' ||
            typeof row.reason !== 'string'
          )
            throw invalid();
          return { name: row.name, reason: row.reason };
        })
        .filter((row) => !included.has(outsideKey(row.name)));
    }
    previous = replay.flags;
    if (command === 'summary' && input.values.save)
      input.values.remember = true;
  }
  const now = input.values;
  // Giving one alternative replaces the saved choice of the other.
  if (now.scale !== undefined || now['pt-per-m'] !== undefined) {
    delete previous.scale;
    delete previous['pt-per-m'];
  }
  if (now['no-rooms']) {
    delete previous.rooms;
    delete previous['room-names'];
  }
  if (now.rooms || now['room-names'] !== undefined) delete previous['no-rooms'];
  for (const [key, value] of Object.entries(previous)) {
    if (!allowed[command].has(key)) throw invalid();
    const flag = spec.flags[key];
    if (!flag) throw invalid();
    const valid = (v: unknown) =>
      typeof v === 'string' && (v !== '' || flag.allowEmpty);
    if (flag.multiple) {
      if (!Array.isArray(value) || !value.every(valid)) throw invalid();
      now[key] = merge(key, value, (now[key] as string[] | undefined) ?? []);
    } else {
      if (flag.type === 'boolean' ? value !== true : !valid(value))
        throw invalid();
      now[key] ??= value as string | boolean;
    }
  }
}
