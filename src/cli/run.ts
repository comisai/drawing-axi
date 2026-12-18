// Dispatch: home view with no command, help and version, then one command.
// Everything goes to stdout. Exit codes: 0 ok, 1 error, 2 usage.

import { encode } from '@toon-format/toon';
import { applyAgain } from '../commands/again.ts';
import { area } from '../commands/area.ts';
import { bill } from '../commands/bill.ts';
import {
  AREA_FLAGS,
  FULL_FLAG,
  LIMIT_FLAG,
  PAGE_FLAG,
  readerError,
  SAVE_FLAG,
  SCALE_FLAGS,
} from '../commands/common.ts';
import { edit } from '../commands/edit.ts';
import { DESCRIPTION, home } from '../commands/home.ts';
import { info, scale } from '../commands/info.ts';
import { labels, legend, tags } from '../commands/labels.ts';
import { layers } from '../commands/layers.ts';
import { measure, runs } from '../commands/measure.ts';
import { overlap } from '../commands/overlap.ts';
import { summary } from '../commands/summary.ts';
import { renderCommand, symbols } from '../commands/symbols.ts';
import { writeLayout } from '../commands/workbook.ts';
import { AxiError, usage } from '../errors.ts';
import { errorText, helpBlock } from '../output/toon.ts';
import { VERSION } from '../version.ts';
import { parseCommand } from './parse.ts';
import { SAVED_JSON } from './saved-json.ts';
import {
  BIN,
  type CommandSpec,
  commandName,
  type FlagSpec,
  type Io,
  usageLine,
} from './table.ts';

const AGAIN: FlagSpec = {
  type: 'string',
  value: '<json>',
  summary: 'Reuse options, give files again',
};
const BILL_OPTIONS = {
  again: AGAIN,
  save: { type: 'string', value: '<json>', summary: 'Save checks and options' },
  preflight: {
    type: 'boolean',
    summary: 'Check rooms and placements',
  },
  'not-quantity-file': {
    type: 'string',
    value: '<file>',
    summary: 'UTF-8 text=reason lines',
  },
} as const;
const BAND_FLAGS = {
  title: { type: 'string', value: '<text>', summary: 'Title on all sheets' },
  note: { type: 'string', value: '<text>', summary: 'First sheet note' },
} as const;

const BILL_SCOPE_FLAGS = {
  'bill-scope': {
    type: 'string',
    value: '<scope>',
    summary: 'Scope for --outside-legend',
  },
  'outside-legend': {
    type: 'string',
    multiple: true,
    value: "'<system>=<other scope>|<evidence>'",
    summary: 'Quote a legend row or note',
  },
} as const satisfies Record<string, FlagSpec>;

const BILL_PAIR_FLAGS = {
  against: {
    type: 'string',
    value: '<other.xlsx>',
    summary: 'Check for repeated approved metres',
  },
} as const satisfies Record<string, FlagSpec>;

/** How near a colour must lie to one legend swatch to resemble it. */
const RESEMBLE_FLAG = {
  type: 'string',
  value: '<d>',
  summary:
    'Print resembles: the one legend system a colour outside the legend lies within this colour distance of, default 30; --save keeps it without the flag; 0 for off',
} as const;

const UNITS_FLAG = {
  type: 'string',
  value: '<m|ft>',
  summary: 'Feet, LF, SF; saves stay in metres',
} as const;

const FILE = [{ name: '<file.pdf>', required: true }];
const LEVEL_CAPTIONS: FlagSpec = {
  type: 'boolean',
  summary: 'Name legend rows only from captions level with their samples',
};
const GAP: FlagSpec = {
  type: 'string',
  value: '<mm>',
  summary: 'Join pieces this far apart on paper, default 8',
};
const FRAME_FLAGS = {
  'keep-drawn-text': {
    type: 'boolean',
    summary: 'Keep text, frames and clouds',
  },
  aside: {
    type: 'string',
    multiple: true,
    value: '<key>=<n>',
    summary:
      'pad .5, span 1.5, glyphs 3, viewport 20%, arcs 6, share 90%, notelines 2',
  },
  'no-items': { type: 'boolean', summary: 'Keep frames as runs' },
  item: {
    type: 'string',
    value: '<selector>=<caption>',
    multiple: true,
    summary: 'Name frames without a matching sample or code',
  },
  'item-nested': {
    type: 'string',
    value: '<outer|inner|separate>',
    summary: 'Bill one outline (default outer) or count both',
  },
  'item-width': { type: 'string', value: '<m-m>', summary: '0.05-1.0 m' },
  'item-aspect': {
    type: 'string',
    value: '<n>',
    summary: 'Length/width, min 4',
  },
  'item-gap': {
    type: 'string',
    value: '<mm>',
    summary: 'Corners, default 0.5',
  },
  'item-tolerance': {
    type: 'string',
    value: '<%>',
    summary: 'Caps, default 15',
  },
} as const;
const SIZE_FLAGS = {
  'reach-learn': {
    type: 'string',
    value: '<on|off>',
    summary: 'Learn size gaps, default on',
  },
  'reach-labels': {
    type: 'string',
    value: '<n>',
    summary: 'Matching labels, default 3',
  },
  'reach-max': {
    type: 'string',
    value: '<n>',
    summary: 'Text heights, default 3',
  },
  'carry-chambers': {
    type: 'string',
    value: '<off|agree>',
    summary: 'Apply agreed sizes, default off',
  },
  'bend-angle': {
    type: 'string',
    value: '<deg>',
    summary: 'Slope turns, default 30',
  },
  'chamber-width': {
    type: 'string',
    value: '<n>',
    summary: 'Stop at n widths, default 4',
  },
  'size-same': {
    type: 'string',
    multiple: true,
    value: '<a>=<b>',
    summary: 'Equivalent sizes, repeatable',
  },
  'size-margin': {
    type: 'string',
    value: '<ratio>',
    summary: 'Best/next fit, default 0.5',
  },
} as const;
const ID_FLAGS = {
  'id-series-min': {
    type: 'string',
    value: '<n>',
    summary: 'Unsized series minimum, default 3',
  },
  reach: { type: 'string', value: '<mm>', summary: 'Tag to symbol, default 5' },
} as const;
const GROUP_GAP: FlagSpec = {
  type: 'string',
  multiple: true,
  value: '<name>=<mm>',
  summary: 'Override --gap for one group',
};
const MIN: FlagSpec = {
  type: 'string',
  value: '<mm>',
  summary: 'Minimum run length on paper, default 6',
};
const LAYER: FlagSpec = {
  type: 'string',
  multiple: true,
  value: '<layer>',
  summary: 'Layer, LAYER@#rrggbb, or a --by style row',
};
const INCLUDE_OFF: FlagSpec = {
  type: 'boolean',
  summary: 'Include switched-off layers',
};
const GROUP: FlagSpec = {
  type: 'string',
  multiple: true,
  value: '<name>=<layer>',
  summary: 'Group layers as in sewer=SEWER+VENT',
};
const MATCH: FlagSpec = {
  type: 'string',
  value: '<regex>',
  summary: 'Only labels whose text matches, ignoring case',
};
const SOURCE: FlagSpec = {
  type: 'string',
  value: '<kind>',
  summary: 'shx (stroke-font text), text (font text), note (comments) or all',
};
const EACH: FlagSpec = {
  type: 'boolean',
  summary: 'One row per item with its place, instead of counts',
};

export const COMMANDS: readonly CommandSpec[] = [
  {
    name: '',
    args: [],
    flags: {},
    summary: 'Home view: the PDF drawings in this folder',
    run: home,
  },
  {
    name: 'info',
    args: FILE,
    flags: { page: PAGE_FLAG, ...SCALE_FLAGS, full: FULL_FLAG },
    summary:
      'What a sheet holds: size, scale, layers, labels, and what is missing',
    run: info,
  },
  {
    name: 'summary',
    args: FILE,
    flags: {
      again: AGAIN,
      remember: { type: 'boolean', summary: 'Save options for --again' },
      ...SCALE_FLAGS,
      'pt-per-m': {
        ...SCALE_FLAGS['pt-per-m'],
        summary: 'Points per metre',
      },
      out: {
        type: 'string',
        value: '<file.png|file.svg>',
        summary: 'Draw with labels',
      },
      risers: {
        type: 'string',
        value: '<words>',
        summary: 'Riser words, default UP|DN|DOWN',
      },
      ...BAND_FLAGS,
      xlsx: {
        type: 'string',
        value: '<file.xlsx>',
        summary: 'Write workbook',
      },
      exclude: {
        ...AREA_FLAGS.exclude,
        summary: 'Leave a box out',
      },
      ...FRAME_FLAGS,
      'frames-listed': {
        type: 'string',
        value: '<n>',
        summary: 'Skipped frame kinds, default 5. Use 0 for counts only',
      },
      ...ID_FLAGS,
      reach: {
        ...ID_FLAGS.reach,
        summary: 'Fix size reach (default 1.5), tag and frame reach (5)',
      },
      ...SIZE_FLAGS,
      'repeat-reach': {
        type: 'string',
        value: '<mm>',
        summary: 'Run and end ID reach, default 5',
      },
      'repeat-tolerance': {
        type: 'string',
        value: '<mm>',
        summary: 'Repeated span difference, default 0.5',
      },
      'main-view': {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary: 'Plan field',
      },
      'storey-box': {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary: 'Storey box',
      },
      'storey-word': {
        type: 'string',
        multiple: true,
        value: '<word>',
        summary: 'A storey word',
      },
      'sheet-floors': {
        type: 'string',
        value: '<floors>',
        summary: 'Floors shown',
      },
      'list-layer': {
        type: 'string',
        multiple: true,
        value: '<layer>',
        summary: 'List grey layer',
      },
      legend: {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary: 'Legend box',
      },
      key: {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary: 'Symbol key box',
      },
      open: {
        type: 'string',
        multiple: true,
        value: '<name>=<box>',
        summary: 'Measured apart',
      },
      empties: {
        type: 'string',
        multiple: true,
        value: '<system>[=<why>]',
        summary: 'System the boxes may empty',
      },
      'legend-style-m': {
        type: 'string',
        value: '<m>',
        summary: 'Legend-style minimum, 0 < m ≤ 0.5',
      },
      'resemble-within': {
        ...RESEMBLE_FLAG,
        summary: 'Show; default 30; 0 off',
      },
      'part-mm': {
        type: 'string',
        value: '<mm>',
        summary: 'Part mm, default 50',
      },
      'cut-share': {
        type: 'string',
        value: '<percent>',
        summary: 'Drawn length cut (%), default 50',
      },
      force: {
        type: 'boolean',
        summary: 'Overwrite files',
      },
      system: {
        type: 'string',
        multiple: true,
        value: '<name>=<layer>',
        summary: 'Name a system as in --group',
      },
      'legend-from': {
        type: 'string',
        value: '<pdf[:page]>',
        summary: 'Other legend sheet',
      },
      units: { ...UNITS_FLAG, summary: 'Feet; saves stay in metres' },
      page: PAGE_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary: 'Scale, systems, symbols, rooms and checks',
    run: summary,
  },
  {
    name: 'scale',
    args: FILE,
    flags: { page: PAGE_FLAG, ...SCALE_FLAGS, save: SAVE_FLAG },
    summary: 'The scale used and why; a bar over 2% off needs a dimension',
    run: scale,
  },
  {
    name: 'layers',
    args: FILE,
    flags: {
      'include-off': INCLUDE_OFF,
      match: {
        type: 'string',
        value: '<text>',
        summary: 'Only layers whose name contains this',
      },
      split: {
        type: 'boolean',
        summary: 'One row per colour of each layer',
      },
      by: {
        type: 'string',
        value: '<color|style|fill>',
        summary:
          'Split by color (default); by style: colour, line width and dash, each row a --layer name, for a sheet in greys; or fill: only the pipes drawn as filled bands, by colour and width, with diameter and legend code',
      },
      own: {
        type: 'boolean',
        summary: 'Leave out layers of referenced files, whose names hold a bar',
      },
      'resemble-within': RESEMBLE_FLAG,
      gap: GAP,
      min: MIN,
      ...AREA_FLAGS,
      ...SCALE_FLAGS,
      page: PAGE_FLAG,
      limit: LIMIT_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary: 'Layers with the length of straight runs drawn on each',
    run: layers,
  },
  {
    name: 'legend',
    args: FILE,
    flags: {
      source: SOURCE,
      'level-captions': LEVEL_CAPTIONS,
      ...AREA_FLAGS,
      page: PAGE_FLAG,
      limit: { ...LIMIT_FLAG, summary: 'Rows to show, default 40' },
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary: 'Legend lines paired with the layer and colour of their samples',
    run: legend,
  },
  {
    name: 'labels',
    args: FILE,
    flags: {
      match: {
        ...MATCH,
        summary:
          'Match text ignoring case. Plain codes list uncertain labels separately. Use --exact to search as written.',
      },
      source: SOURCE,
      each: EACH,
      sizes: {
        type: 'boolean',
        summary: 'The pipe sizes the labels name, with counts',
      },
      count: {
        type: 'string',
        multiple: true,
        value: "'<text>[|<variant>]'",
        summary:
          'Count labels of this text, case, quote marks and final letter forms aside, one a place, by the size in their tag frame; each | variant is listed with its own count, and one sharing no word with the text is refused without --same-item; near spellings are listed, not counted; --save for bill --counts',
      },
      exact: {
        type: 'boolean',
        summary:
          'Match and count texts as written: case, quote marks and final letter forms are not folded',
      },
      'keep-legend': {
        type: 'boolean',
        summary: "With --count, count the legend box's samples too",
      },
      'same-item': {
        type: 'boolean',
        summary:
          'With --count, confirm a | variant that shares no word with its text, such as an abbreviation or a name in another language, as the same item; without it such a variant found on the sheet is refused',
      },
      ...AREA_FLAGS,
      page: PAGE_FLAG,
      limit: LIMIT_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary:
      'Read the sheet’s labels and report font text that is missing or unreliable',
    run: labels,
  },
  {
    name: 'tags',
    args: FILE,
    flags: {
      key: {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary:
          'Read frame samples and captions here and omit this box from counts',
      },
      ...ID_FLAGS,
      loose: {
        type: 'boolean',
        summary:
          'Pair any id with a size stacked beside it, framed or not, as before 0.3.12',
      },
      match: MATCH,
      source: SOURCE,
      each: EACH,
      risers: {
        type: 'string',
        value: "'<word>[|<word>]'",
        summary:
          'Words that mark a one-label riser with its size, default UP|DN|DOWN; none for no risers',
      },
      ...AREA_FLAGS,
      page: PAGE_FLAG,
      limit: LIMIT_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary:
      'Riser tags by series, size and frame, with the frame’s legend line',
    run: tags,
  },
  {
    name: 'runs',
    args: FILE,
    flags: {
      'include-off': INCLUDE_OFF,
      layer: LAYER,
      group: GROUP,
      gap: GAP,
      'group-gap': GROUP_GAP,
      min: MIN,
      ...AREA_FLAGS,
      ...SCALE_FLAGS,
      page: PAGE_FLAG,
      limit: LIMIT_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary:
      'The straight runs on chosen layers, each with its length and ends',
    run: runs,
  },
  {
    name: 'measure',
    args: FILE,
    flags: {
      'include-off': INCLUDE_OFF,
      group: GROUP,
      layer: LAYER,
      gap: GAP,
      'group-gap': GROUP_GAP,
      min: MIN,
      reach: {
        type: 'string',
        value: '<mm>',
        summary: 'Fix size reach, default 1.5 then learn',
      },
      ...SIZE_FLAGS,
      'why-unsized': { type: 'boolean', summary: 'Explain each unsized run' },
      plain: {
        type: 'boolean',
        summary: 'Include standalone sizes unclaimed by riser tags',
      },
      bands: {
        type: 'boolean',
        summary: 'A group per band colour no group takes',
      },
      ...AREA_FLAGS,
      ...SCALE_FLAGS,
      page: PAGE_FLAG,
      limit: { ...LIMIT_FLAG, summary: 'Size rows to show, default 40' },
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary:
      'Run length by group and pipe size. Read size_conflicts with sized_by',
    run: measure,
  },
  {
    name: 'overlap',
    args: [
      { name: '<general.pdf>', required: true },
      { name: '<detail.pdf>', required: true, variadic: true },
    ],
    flags: {
      ...FRAME_FLAGS,
      key: {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary: 'Frame key on each sheet',
      },
      legend: {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary: 'Frame legend on each sheet',
      },
      reach: {
        type: 'string',
        value: '<mm>',
        summary: 'Frame code reach, default 5',
      },
      layer: {
        ...LAYER,
        summary:
          'A system to net, as on the detail sheet; default every band colour, else every layer and colour',
      },
      group: GROUP,
      near: {
        type: 'string',
        value: '<mm>',
        summary: 'Runs this close on general paper are on both, default 2',
      },
      gap: GAP,
      min: MIN,
      region: {
        ...AREA_FLAGS.region,
        summary: 'Only this box of the detail sheet, in its points',
      },
      exclude: {
        ...AREA_FLAGS.exclude,
        summary:
          'Leave this box of the detail sheet out, such as its title block',
      },
      page: { ...PAGE_FLAG, summary: 'Page of the general sheet, default 1' },
      'general-summary': {
        type: 'string',
        value: '<file.json>',
        summary: 'Use the saved general summary’s excluded boxes',
      },
      'general-exclude': {
        ...AREA_FLAGS.exclude,
        summary: 'Exclude a general-sheet box in its own points',
      },
      'detail-page': {
        ...PAGE_FLAG,
        summary: 'Page of the detail sheet, default 1',
      },
      scale: {
        ...SCALE_FLAGS.scale,
        summary:
          'The general sheet’s scale, when it states none or the wrong one',
      },
      'detail-scale': {
        ...SCALE_FLAGS.scale,
        summary:
          'The detail sheet’s scale, when it states none or the wrong one',
      },
      limit: LIMIT_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary:
      'Net per system the pipe detail sheets share with the general sheet',
    run: overlap,
  },
  {
    name: 'bill',
    args: [
      { name: '[<floor>=]<summary.json>', required: true, variadic: true },
    ],
    flags: {
      ...BILL_OPTIONS,
      'tag-identity': {
        type: 'string',
        value: '<number|place>',
        summary: 'Default number',
      },
      'count-ids': {
        type: 'string',
        value: '<points|numbers>',
        summary: 'Default points',
      },
      ...BAND_FLAGS,
      xlsx: {
        type: 'string',
        required: true,
        value: '<file.xlsx>',
        summary: 'Workbook path',
      },
      overlap: {
        type: 'string',
        multiple: true,
        value: '<overlap.json>',
        summary: 'Net overlaps',
      },
      rows: {
        type: 'string',
        value: '<rows.csv>',
        summary: 'Bill and gap rows',
      },
      counts: {
        type: 'string',
        multiple: true,
        value: "'<floor>=<counts.json>'",
        summary: 'Labels/tags/symbols',
      },
      'literal-layers': {
        type: 'boolean',
        summary: 'File one matching labelled run per selector',
      },
      assign: {
        type: 'string',
        multiple: true,
        value: "'<#rrggbb|selector>=<system>'",
        summary: 'File by system, retain direct sizes',
      },
      'not-pipe': {
        type: 'string',
        multiple: true,
        value: "'<selector>=<reason>'",
        summary: 'Unlabelled outlines ≥90% per floor',
      },
      outside: {
        type: 'string',
        multiple: true,
        value: "'<group>=<reason>'",
        summary: 'Unverified or background lines only. No legend systems',
      },
      ...BILL_SCOPE_FLAGS,
      'in-total': {
        type: 'string',
        multiple: true,
        value: '<group>',
        summary: 'Include group',
      },
      storeys: {
        type: 'string',
        multiple: true,
        value: "'<floor>=<n>'",
        summary: 'Repeat floor',
      },
      sheet: {
        type: 'string',
        multiple: true,
        value: "'<title>=<sheet.csv>'",
        summary: 'Add sheet',
      },
      'own-title': {
        type: 'string',
        multiple: true,
        value: "'<own>=<new>'",
        summary: 'Rename sheet',
      },
      rooms: {
        type: 'boolean',
        summary: 'Include rooms',
      },
      'no-rooms': {
        type: 'boolean',
        summary: 'No Rooms sheet',
      },
      'room-names': {
        type: 'string',
        allowEmpty: true,
        value: "'<name>|<name>'",
        summary: "Only these, '' for none",
      },
      lang: {
        type: 'string',
        value: '<en|he>',
        summary: 'Default en',
      },
      'owner-labels': {
        type: 'string',
        value: '<json>',
        summary: 'Palette and words',
      },
      'colour-within': {
        type: 'string',
        value: '<d>',
        summary: 'Default 128',
      },
      'answer-limit': {
        type: 'string',
        value: '<MiB>',
        summary: 'Default 16, max 256',
      },
      'ask-over': {
        type: 'string',
        value: '<pct>',
        summary: 'Floor %, default 5',
      },
      'labelled-share': {
        type: 'string',
        value: '<pct>',
        summary: 'Default 10',
      },
      'label-words': {
        type: 'string',
        value: '<on|off>',
        summary: 'Default on',
      },
      'min-label-runs': {
        type: 'string',
        value: '<n>',
        summary: 'Default 2',
      },
      confirm: {
        type: 'string',
        multiple: true,
        value: '<system>',
        summary: 'Owner confirmation',
      },
      labels: {
        type: 'string',
        multiple: true,
        value: "'[<floor>=]<labels.json>'",
        summary: 'Find unfiled kinds',
      },
      'not-quantity': {
        type: 'string',
        multiple: true,
        value: "'<text>=<reason>'",
        summary: 'Uncounted kind',
      },
      'pipe-words': {
        type: 'string',
        value: "'<word>|<word>'",
        summary: 'Pipe words or none',
      },
      'not-relevant': {
        type: 'string',
        multiple: true,
        value: "'<words>=<reason>'",
        summary: 'Ignore differing note',
      },
      'not-repeat': {
        type: 'string',
        multiple: true,
        value: '<row>[,<row>]',
        summary: 'Distinct --rows pipe',
      },
      'kind-labels': {
        type: 'string',
        value: '<n>',
        summary: 'Default 2',
      },
      heads: {
        type: 'string',
        value: "'<word>|<word>'",
        summary: 'Default head',
      },
      'head-range': {
        type: 'string',
        value: '<min>-<max>',
        summary: 'm per head, default 2-5',
      },
      'not-symbol': {
        type: 'string',
        multiple: true,
        value: "'<title|view>=<word>'",
        summary: 'Ignore word',
      },
      units: {
        ...UNITS_FLAG,
        summary: 'Default m',
      },
      force: {
        type: 'boolean',
        summary: 'Replace workbook',
      },
      check: {
        type: 'string',
        alone: true,
        value: '<file.xlsx>',
        summary: 'Verify stamp',
      },
      ...BILL_PAIR_FLAGS,
      full: FULL_FLAG,
    },
    summary: 'Bill by floor from saved summaries',
    run: bill,
  },
  {
    name: 'workbook',
    args: [],
    flags: {
      layout: {
        type: 'string',
        required: true,
        value: '<layout.json>',
        summary:
          'JSON such as {"sheets":[{"name":"Areas","csv":"areas.csv"}]}. CSV paths are relative to the layout',
      },
      xlsx: {
        type: 'string',
        required: true,
        value: '<out.xlsx>',
        summary: 'Styled workbook to write',
      },
      force: { type: 'boolean', summary: 'Replace the output if it exists' },
    },
    summary: 'Style CSV tables as a workbook',
    run: writeLayout,
  },
  {
    name: 'symbols',
    args: FILE,
    flags: {
      'for-bill': {
        type: 'boolean',
        summary: 'Seal symbol counts for bill --counts with --save',
      },
      layer: {
        ...LAYER,
        summary:
          'Layer, colour or line style to count; omit it with --by style for every style',
      },
      by: {
        type: 'string',
        value: '<style>',
        summary: 'style: list shape kinds in every line style',
      },
      join: {
        type: 'string',
        value: '<mm>',
        summary: 'Pieces this close on paper are one symbol, default 1.5',
      },
      'max-piece': {
        type: 'string',
        value: '<mm>',
        summary: 'Pieces larger than this on paper are lines, default 30',
      },
      'max-symbol': {
        type: 'string',
        value: '<mm>',
        summary:
          'A larger group on paper is split as symbols on a line; default 20',
      },
      'depth-reach': {
        type: 'string',
        value: '<mm>',
        summary:
          'A depth label (H=) names an outline this close on paper, default 5',
      },
      attached: {
        type: 'string',
        value: '<n>',
        summary:
          'Count a symbol as wide as a kind, up to n times as long, in it; default 2',
      },
      'kinds-out': {
        type: 'string',
        value: '<file.png>',
        summary: 'Also draw one of each kind, to name them',
      },
      key: {
        type: 'string',
        value: '<x0,y0,x1,y1>',
        summary:
          'Symbol key box: list each sample and how many are placed outside it; drawn atop --kinds-out',
      },
      ...AREA_FLAGS,
      ...SCALE_FLAGS,
      page: PAGE_FLAG,
      limit: LIMIT_FLAG,
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary:
      'Count by shape and size, with overlays at one centre; --by style lists every line style',
    run: symbols,
  },
  {
    name: 'area',
    args: FILE,
    flags: {
      layer: {
        ...LAYER,
        summary:
          'The walls: a layer, LAYER@#rrggbb, a --by style row or a knock-out candidate; default: the style, band or knock-out that closes most',
      },
      opening: {
        type: 'string',
        value: '<m>',
        summary:
          'Close wall gaps, such as doors, up to this many metres; default 3',
      },
      'min-void': {
        type: 'string',
        value: '<m2>',
        summary: 'Smallest marked void taken off, in m²; default 1',
      },
      void: {
        type: 'string',
        multiple: true,
        value: '<x,y>',
        summary: 'Space round this point is a void',
      },
      view: {
        type: 'string',
        value: '<auto|plan|section>',
        summary:
          'auto: a stack of strips across the outline is a section, and no void marked in one is taken off; plan: none is; section: any strip is a storey. Default auto',
      },
      ...AREA_FLAGS,
      ...SCALE_FLAGS,
      out: {
        type: 'string',
        value: '<file.png|file.svg>',
        summary: 'Also draw the outline over the lines',
      },
      force: {
        type: 'boolean',
        summary: 'Replace the --out file if it exists',
      },
      page: PAGE_FLAG,
      limit: {
        ...LIMIT_FLAG,
        summary: 'Voids and room labels to show, default 10',
      },
      full: FULL_FLAG,
      save: SAVE_FLAG,
    },
    summary: 'Floor area: gross, net of voids, and room by room',
    run: area,
  },
  {
    name: 'render',
    args: FILE,
    flags: {
      out: {
        type: 'string',
        required: true,
        value: '<file.png|file.svg>',
        summary: 'Write a PNG preview or an SVG picture',
      },
      layer: LAYER,
      region: AREA_FLAGS.region,
      labels: { type: 'boolean', summary: 'Draw the labels too' },
      grid: {
        type: 'boolean',
        summary: 'Draw a coordinate grid, in points from the top-left corner',
      },
      width: {
        type: 'string',
        value: '<px>',
        summary:
          'Picture width in pixels, default 1600. PNG fits within 1568 px on both sides',
      },
      zoom: {
        type: 'string',
        value: '<n>',
        summary:
          "Pixels per sheet point instead of --width: a sharp crop of a region, such as a scanned schematic's",
      },
      force: {
        type: 'boolean',
        summary: 'Replace the --out file if it exists',
      },
      page: PAGE_FLAG,
    },
    summary: 'Write a PNG or SVG picture of chosen layers and area',
    run: renderCommand,
  },
  {
    name: 'edit',
    args: FILE,
    flags: {
      ops: {
        type: 'string',
        required: true,
        value: '<ops.json>',
        summary:
          "Bind ops to source_sha256 from info --full and page. set_text (empty removes font text, like copies matching isolated SHX ink), add_text, restyle_run, delete_run, reroute, add_polyline, add_arrow, add_cloud, delete_markup (a colour's clouds, notes and comments in a region), erase_ink (a colour drawn in pictures, in a region), highlight_text, remove_annotations. like copies the run or the arrow at a point, colour exactly as the drawing writes it",
      },
      out: {
        type: 'string',
        required: true,
        value: '<new.pdf>',
        summary: 'The new file; an existing file is never replaced',
      },
      check: {
        type: 'boolean',
        summary:
          'List labels, pipe gaps, lines and arrows changed in each region or cloud, and anything changed outside them',
      },
      preview: {
        type: 'boolean',
        summary:
          'Verify a bound edit in memory. Report changes and the output digest without writing the proposed PDF',
      },
      'expect-sha256': {
        type: 'string',
        value: '<hash>',
        summary: 'Write only if the verified PDF matches this preview digest',
      },
      'keep-out': {
        type: 'string',
        value: '<areas.json>',
        summary:
          'With --check: areas to keep line out of, as [{"name", "region": [x0, y0, x1, y1] or points, "holes"?: [region]}] in sheet points. Lists the line inside each before and after and where it enters, and the unchanged runs each new path crosses that the old one did not',
      },
      save: SAVE_FLAG,
      page: PAGE_FLAG,
    },
    summary:
      'Edit labels, widths, lines, arrows, clouds and comments in a new PDF, then verify it',
    run: edit,
  },
  {
    name: 'help',
    args: [{ name: '<command>', required: false }],
    flags: {
      all: { type: 'boolean', summary: 'Show detailed help for every command' },
    },
    summary: 'Show help for one command or all commands',
    run: async () => '',
  },
];

const HOME = COMMANDS[0] as CommandSpec;
const HELP_FLAGS = new Set(['--help', '-h']);
const VERSION_FLAGS = new Set(['--version', '-v', '-V']);

export function topHelp(all = false): string {
  return `${encode({
    description: DESCRIPTION,
    usage: `${BIN} [command] [flags]`,
    commands: COMMANDS.map((c) =>
      all
        ? commandReference(c)
        : {
            command: commandName(c),
            summary: c.summary,
          },
    ),
    positions:
      'x,y in points from the top-left corner of the sheet, x right and y down; 72 points are one inch on paper',
    settings:
      'COMIS_DEADLINE (epoch ms): stop reading and say so before this time. DRAWING_AXI_CACHE: sheet, summary step and Node cache folder (default ~/.cache/drawing-axi), or off',
  })}\n${
    all
      ? ''
      : helpBlock([
          `Run \`${BIN} help <command>\` for its flags`,
          `Run \`${BIN} help --all\` for every command's flags and saved JSON shapes`,
        ])
  }`;
}

function commandReference(spec: CommandSpec) {
  const flags = Object.entries(spec.flags).map(([name, f]) => ({
    flag:
      f.type === 'string' ? `--${name} ${f.value ?? '<value>'}` : `--${name}`,
    summary: f.multiple ? `${f.summary} (repeatable)` : f.summary,
  }));
  const savedJson = SAVED_JSON[spec.name];
  return {
    command: commandName(spec),
    summary: spec.summary,
    // Long help already lists each option with its value and default.
    usage:
      spec.name === 'summary'
        ? `${usageLine({ ...spec, flags: {} })} [flags]`
        : usageLine(spec),
    ...(flags.length ? { flags } : {}),
    ...(savedJson ? { saved_json: savedJson } : {}),
  };
}

export function commandHelp(spec: CommandSpec): string {
  return `${encode(commandReference(spec))}\n`;
}

function find(name: string): CommandSpec | undefined {
  return COMMANDS.find((c) => c.name === name && c.name !== '');
}

function unknownCommand(name: string): AxiError {
  const shown = /^[a-z][a-z-]{0,30}$/.test(name)
    ? `\`${name}\``
    : 'that command';
  const list = COMMANDS.filter((c) => c.name).map((c) => c.name);
  return usage(`Unknown command ${shown}. Commands: ${list.join(', ')}.`);
}

export async function main(argv: string[], io: Io): Promise<number> {
  let spec: CommandSpec = HOME;
  let usageText = `${BIN} [command] [flags]`;
  try {
    const first = argv[0];
    if (argv.length === 1 && first && VERSION_FLAGS.has(first)) {
      io.stdout(`${VERSION}\n`);
      return 0;
    }
    if (argv.length === 1 && first && HELP_FLAGS.has(first)) {
      io.stdout(topHelp());
      return 0;
    }
    let rest = argv;
    if (first && !first.startsWith('-')) {
      const found = find(first);
      if (!found) throw unknownCommand(first);
      spec = found;
      rest = argv.slice(1);
    }
    const beforeTerminator = rest.includes('--')
      ? rest.slice(0, rest.indexOf('--'))
      : rest;
    if (beforeTerminator.some((a) => HELP_FLAGS.has(a))) {
      io.stdout(commandHelp(spec));
      return 0;
    }
    const command = spec;
    // Keep the bill's diagnostic usage and flags as before for existing calls.
    if (
      spec.name === 'bill' &&
      !Object.keys(BILL_SCOPE_FLAGS).some((flag) =>
        beforeTerminator.some(
          (arg) => arg === `--${flag}` || arg.startsWith(`--${flag}=`),
        ),
      )
    ) {
      const {
        'bill-scope': _scope,
        'outside-legend': _outside,
        ...flags
      } = spec.flags;
      spec = { ...spec, flags };
    }
    if (spec.name === 'bill') {
      for (const flag of [
        'against',
        'not-pipe',
        'owner-labels',
        'colour-within',
        'answer-limit',
      ]) {
        if (
          beforeTerminator.some(
            (arg) => arg === `--${flag}` || arg.startsWith(`--${flag}=`),
          )
        )
          continue;
        const { [flag]: _unused, ...flags } = spec.flags;
        spec = { ...spec, flags };
      }
    }
    // Existing refusals keep their usage lines until a new option is used.
    const additions =
      spec.name === 'bill'
        ? Object.keys(BILL_OPTIONS)
        : spec.name === 'summary'
          ? ['again', 'remember']
          : spec.name === 'symbols'
            ? ['for-bill']
            : [];
    if (
      additions.length &&
      !additions.some((k) =>
        beforeTerminator.some((a) => a === `--${k}` || a.startsWith(`--${k}=`)),
      )
    ) {
      spec = {
        ...spec,
        flags: Object.fromEntries(
          Object.entries(spec.flags).filter(([k]) => !additions.includes(k)),
        ),
      };
    }
    // Reading errors, including a locked PDF, keep the same usage with
    // the annotation filter on or off. Help always lists the full command.
    const {
      'repeat-reach': _repeatReach,
      'repeat-tolerance': _repeatTolerance,
      'size-same': _same,
      'size-margin': _margin,
      'reach-learn': _learn,
      'reach-labels': _reachLabels,
      'reach-max': _reachMax,
      'carry-chambers': _carry,
      'why-unsized': _why,
      'chamber-width': _chamber,
      'bend-angle': _bend,
      'no-items': _off,
      item: _item,
      'item-width': _width,
      'item-nested': _nested,
      'frames-listed': _listed,
      'item-aspect': _aspect,
      'item-gap': _gap,
      'item-tolerance': _tol,
      aside: _aside,
      'keep-drawn-text': _keep,
      ...diagnostic
    } = spec.flags;
    const omit =
      spec.name === 'tags' || spec.name === 'summary'
        ? Object.keys(ID_FLAGS)
        : spec.name === 'overlap'
          ? ['key', 'legend', 'reach']
          : spec.name === 'bill'
            ? ['tag-identity', 'count-ids']
            : [];
    usageText = usageLine({
      ...spec,
      flags: Object.fromEntries(
        Object.entries(diagnostic).filter(([k]) => !omit.includes(k)),
      ),
    });
    const parsed = parseCommand(spec, rest);
    if (spec.name === 'help') {
      const target = parsed.positionals[0];
      const all = parsed.values.all === true;
      if (all && target) throw usage('Use --all without a command name.');
      if (!target) {
        io.stdout(topHelp(all));
        return 0;
      }
      const found = find(target);
      if (!found) throw unknownCommand(target);
      io.stdout(commandHelp(found));
      return 0;
    }
    const input = { ...parsed, io };
    if (input.values.again !== undefined) applyAgain(input, command);
    io.stdout(await spec.run(input));
    return 0;
  } catch (thrown) {
    const error = readerError(thrown);
    const axi =
      error instanceof AxiError
        ? error
        : new AxiError(
            'internal_error',
            'drawing-axi failed unexpectedly. Run the command once more; if it fails again, report it.',
          );
    io.stdout(errorText(axi, usageText));
    return axi.exitCode;
  }
}
