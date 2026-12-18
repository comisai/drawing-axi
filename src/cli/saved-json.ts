// TypeScript-style shapes for --save files. A question mark marks a key that
// may be absent. Coordinates are PDF points from the top-left of the sheet.
const xy = 'x: number, y: number';
const box = '{x0, y0, x1, y1: number}';
const scale =
  "ratio: number, pt_per_m: number, basis: 'flag' | 'bar' | 'label'";
const labelPage = 'file: string, text_status?: string';
const tag = `{tag: string, series: string, size: string, frame: string, ${xy}}`;

const lengthWarning = 'Mixed scales add scale_warning to length rows.';

export const SAVED_JSON: Readonly<Record<string, string[]>> = {
  scale: [
    '{file: string, scale: string, pt_per_m: number, basis: string, scale_bar: string | null, plotted_at: string | null, stated: string, conflict?: string, sheet_covers: string, one_metre: string}',
    'Architectural scales in inches per foot are reported as 1:N. conflict is present when the sheet states another ratio. The ratio used is the one nearest the largest view; a caption naming a detail or section view ranks below the others. A caption that names a graphic bar (visual or graphic scale) is not a stated ratio.',
  ],
  layers: [
    '{file: string, scale: string, ink?: string, layers: {layer: string, run_m: number | null, strokes: number, color: string}[]}',
    '--by style: each layer is named as --layer takes it, such as (no layer)@#666666 w0.70 solid, and has no color key.',
    '--by fill: only pipes drawn as filled bands, each named as --layer takes it, such as (no layer)@#ff7f00 w9.10 band, with diameter_mm: number | null and legend: string | null (the code or caption beside the swatch of its colour), no color key.',
    '--by fill, when a band colour is not in the legend: not_in_legend: {layer?: string, color: string, run_m: number | null, sizes: {diameter_mm: number | null, run_m: number | null}[], nearest: string | null, labels_on: string | null, labels: {text: string, count: number}[], named: string | null, runs_with: string | null}[]; then resembles?: {layer?, color, resembles, within, near: {system, distance}[]}[] and the resemblance line. sizes: length by diameter. resembles: only the colours a swatch lies within --resemble-within of; resembles names the one system, or - for two or more. labels_on: its pipe labels, most frequent first; labels: all. named: the legend system they name. runs_with: a named system it runs beside.',
    'The ink key is present when the ink is all or almost all greys and the split is not by style.',
    lengthWarning,
  ],
  legend: [
    `{${labelPage}, box: string | null, unread?: string, named_by_line?: string, confirmed?: boolean, confidence?: number, doubts?: string[], legend: {text: string, layer: string, color: string, at: string}[]}`,
    'confirmed, confidence: over the whole sheet only; doubts when not confirmed. unread: rows whose caption is unreliable, unnamed; named_by_line: such rows named by the whole line under or over each caption.',
  ],
  labels: [
    'A plain --match code can add ambiguous[] with text, count and at.',
    `Default: {${labelPage}, page: number, labels: {text: string, count: number, at: string}[]}; bill --labels takes it`,
    `--each: {${labelPage}, page: number, labels: {text: string, ${xy}, source: 'shx' | 'text' | 'note', stored?: string | null}[]}`,
    `--sizes (takes precedence over --each): {${labelPage}, sizes: {code: string, size: string, slope: string, labels: number}[], duct_sizes?: {size: string, labels: number}[]}`,
    `--count: {${labelPage}, page: number, counted: string, settings: {region, exclude, source, spelling, keep_legend, same_item}, legend_box: [x0, y0, x1, y1] | null, counts: {text: string, variants: string[], size: string | null, count: number, places: [x, y][], left_out: number, outside_region?: number}[], spellings?: {text, spelling: string, count: number}[], near?: {text, near: string, count: number, at, places}[], by_variant?: {text, variant: string, count: number, shares_word: boolean, places: [x, y][]}[], sealed: string}; bill --counts takes it unchanged`,
    'The stored key is present with --each --full. It is the stored text where decoding changed it, or unreliable when the text cannot be trusted. The text_status key is present when font text could not be decoded, comes from a broken character map, or lost letters.',
  ],
  tags: [
    `Default: {${labelPage}, page: number, sheet_key: string, counted: string, settings: {region, exclude, key?, source, risers, loose}, ids?: {id, series, number, size, places, joined_with}[], ambiguous_ids?[], legend_samples: {shape, caption, at: string}[], tags: {series, size, frame: string, count: number, legend: string | null, tags: string}[], places: ${tag}[], risers: {series, size: string, count: number, tags: string}[], riser_places: {text, series, size, direction: string, ${xy}}[], sealed: string}; bill --counts takes it unchanged`,
    `--each: {${labelPage}, page: number, source_sha256: string, tags: ${tag}[], risers: {text, series, size, direction: string, ${xy}}[]}`,
    'frame: circle, N corners, N corners turned D degrees, other outline, or none (with --loose); risers tags: their directions.',
    'The output head also says level_tags (T.L./I.L. pipe levels, never fixtures) and depth_labels (H=) when the sheet has them; they are not saved here.',
  ],
  runs: [
    `{file: string, scale: {${scale}}, runs: {group: string, length_m: number, from: string, to: string, pieces: number}[]}`,
    'The from and to strings keep fractional points in x,y. Displayed ends round to whole points.',
    lengthWarning,
  ],
  measure: [
    `{file: string, page: number, scale: {${scale}, text: string}, size_labels: string, duct_sizes?: string, pictures?, gaps?, colours?, band_widths?, bands_left_out?, bands_note?, settings_text: string,`,
    ` settings: {gap_mm, min_mm, reach_mm, reach_labels?: number, carry_chambers?: 'agree', plain_size_labels, bands: boolean, region: ${box} | null, exclude: ${box}[]},`,
    ' groups: {group: string, length_m, runs, sized_m, unsized_m, along_m, edge_pairs: number, edge_pair_labels?: {none, one, several, each_edge, outlined: number}, layers: string[]}[],',
    ' size_proposals?: {group, size, at, length_m, labels, applied}[], unsized_why?[], size_conflicts?: {group, at, length_m, given, own, labels, outcome}[],',
    ' unplaced: {label, size: string, code: string | null, x, y: number, reason?, off_mm?, runs?[]}[],',
    ' sizes: {group, size: string, length_m: number, labelled_m, along_m?, width_m?, od_mm?: number | null, runs: number}[],',
    ' labels: {group, size, label: string, off_mm, labelled_m, runs: number}[], labels_apart: {group, size, label: string, labels: number}[], run_labels: {group, label: string, labels: number}[], run_label_sets: {group: string, labels: string[]}[],',
    " runs: {group: string, layer?: string, size: string | null, basis: 'label' | 'plain' | 'width' | 'neighbour' | 'along' | 'none', label: string | null, od_mm?, edges?: 2, length_m: number, from: [number, number], to: [number, number]}[]}",
    'Keys before one type share it.',
    lengthWarning,
  ],
  edit: [
    '--preview replaces written with proposed and preview. Both --preview and --expect-sha256 include check and require source_sha256 and page.',
    '{written, source: string, source_sha256?: string, page, bytes, operations: number, sha256: string, changes: {op: number, kind, did: string}[], checked: string, warnings: string[], saved?: string}',
    '--check adds check: {regions: {kind: "region" | "cloud", where, summary: string, labels?: {old, new, at: string}[], widths?: {old_gap, new_gap: number, at: string}[], added?: Line[], deleted?: Line[], arrows?: Arrow[]}[], outside: {summary: string, labels?, widths?, added?, deleted?, arrows?}}',
    'Line is {color, dash: string, width_pt: number, from, to: string, points: number}. Arrow is {color, from, to: string, length_pt, width_pt: number, filled: boolean}: to is the tip, and the head points from from to to. where is the box or the cloud polygon. summary is "none" when nothing in that place changed. A removed label has new "none"; an added label has old "none". outside holds changes that fall in no named region or cloud.',
    '--keep-out adds check.keep_out: {summary, settings: string, areas: {name, before_pt, after_pt, unchanged_pt: number, enters: string}[], paths: {op: number, kind: "reroute" | "add_polyline", runs_crossed, short_lines: number}[], crosses: {op: number, line: string, runs, crossed_before, along_pt: number, at: string}[]}',
    'before_pt, after_pt: line deleted from and added inside the area, each outline of a two-line pipe on its own, and not along its edge; unchanged_pt: line still inside in the style of a deleted one; enters: where new line meets its edge, or that it lies between the outlines of a new pipe. crosses: unchanged runs the new path crosses, or lies on for along_pt, that the replaced run did not, by line as --layer takes it; a run the path only ends on is not one. crossed_before: of these, how many a line another operation deletes crossed.',
    'The areas file may also be {areas, gap_mm?: 3, min_mm?: 6}: how far apart pieces of one unchanged run may lie, and the least length of a run; shorter lines crossed are only counted, in short_lines.',
  ],
  area: [
    '{file: string, page: number, scale, settings: {opening_m, min_void_m2, cell_pt, turn_deg: number, view: auto|plan|section, region, exclude}, lines: string[],',
    ' outline: {how: string, polygon: P, perimeter_m, on_line: number, openings: {width_m, x, y: number}[]}, gross_m2, net_m2, outline_m2, precision_m2: number, walls?: string,',
    ' voids: {kind, basis: string, area_m2, stated_m2: number | null, label: string | null, x, y: number, polygon: P | null}[],',
    ' rooms: {room: string | null, label: string, stated_m2: number, measured_m2: number | null, x, y: number}[], rooms_stated_m2, rooms_matched: number, stated_gross: {text: string, stated: number}[],',
    ' spaces: {room: string, area_m2, centre_m2: number | null, x, y: number, polygon: P}[], recesses, attached, others: {area_m2, x, y: number, with_m2?: number, polygon?: P}[], left_out, warnings: string[], candidates?: {layer, gross_m2, on_line}[]}',
    'P is [x, y][]. Keys before a type share it. scale, region, exclude: as in measure. net_m2: gross less voids; outline_m2: with attached spaces; with_m2: a recess closed. spaces: named rooms; centre_m2 to wall centres (one band thickness).',
  ],
  bill: [
    '{replay, floors, checks, not_filed, layer_review?, literal_layers?, answer, sealed}',
  ],
  summary: [
    '{file, page, scale: {as in measure, text} | null, legend_box: B | null, excluded?: B[], excluded_m?, set_aside?[], outline_proof?[], outline_runs?[], items?[], framed_unnamed?[], item_nested?, framed_skipped?[], frames_listed?, framed_skipped_more?, excluded_runs?[], size_conflicts?[], size_proposals?[], settings?, sized_by?[], unplaced?[], size_options?, legend_style_m?, open?[], emptied?[], outside_view?[], legend, legend_candidates?[], totals?, systems[], sizes, runs: as in measure, runs with scale?, note?, unassigned[], unassigned_note?, views[], repeated_views?[], symbols[], legend_samples[], legend_placed?[], symbol_key?[], storeys[], storey_groups[], tag_series[], risers[], rooms[], area?, measured, size_labels, notes[], sheet_floors, checks[], not_read: string[], resembles?: as in layers, by selector, resemblance?, legend_left_out?, sealed}',
    'B is [x0,y0,x1,y1]. --remember adds replay.',
  ],
  overlap: [
    'sheet_key identifies the PDF, page and tool version in both summary and overlap.',
    `{general: {file: string, page: number, scale, sheet_key: string, excluded?: [x0,y0,x1,y1][]}, details: {file: string, page: number, scale, placed: boolean, detail_m, shared_m, fit: {text: string, scale, stated_scale, turn_deg, transform: {a, b, tx, ty}, close_share, share, rms_mm, place: ${box}}}[], settings: {near_mm, gap_mm, min_mm, systems: 'bands' | 'layers' | 'groups', region, exclude}, totals: {general_m, detail_m, shared_m, only_m, net_m}, systems: {system: string, general_m, detail_m, shared_m, only_m, net_m, other_m, on_general: boolean}[], runs: {sheet, system: string, length_m, shared_m, from, to, at_from, at_to}[], note_runs?: {sheet, page, system, length_m, from, to, filtered?: boolean}[], sealed: string}`,
    "Unmarked values are numbers; scale, region and exclude are as in measure. from, to, at_from and at_to are [x, y]: the ends on the detail sheet, then on the general sheet. transform takes a detail point to the general sheet: x' = a x - b y + tx, y' = b x + a y + ty. A sheet not placed has null fit values, at_from, at_to and shared_m, and is left out of totals and systems.",
    'sealed: a hash of the rest; bill refuses a changed file.',
  ],
  symbols: [
    '--for-bill adds page, bill_counts: {text, size, places: [x,y][] }[] and sealed. With --key only its samples are counted, outside the key.',
    `{file: string, symbols: {shape, size: string, parts, count, attached?, with_depth?: number, near_labels?, first_at, layer: string}[], candidates?: {shape, size: string, count: number, of, counted, first_at, layer: string}[], combined?: {shape, size, parts, near_labels?, first_at, layer: string, count: number, places: {x, y: number}[]}[], places: {layer, shape, size: string, parts: number, ${xy}, depth?: string}[], level_tags?: {levels: string, ${xy}}[]}`,
    'Symbol centres in places keep fractional points. first_at rounds to whole points. Keys before a type share it. with_depth: how many a depth label (H=) names; depth is that label. level_tags: the T.L./I.L. tags, not in places.',
    "attached: how many of the count carry a tag, leader or fitting. candidates: other sizes of a kind's shape (of); counted says if in it.",
    'near_labels: labels within 10 mm, as text ×times (on n of count).',
    '--by style: layer is the line style, as --layer takes it.',
  ],
};
