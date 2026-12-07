# drawing-axi

[![CI](https://github.com/comisai/drawing-axi/actions/workflows/ci.yml/badge.svg)](https://github.com/comisai/drawing-axi/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/drawing-axi.svg)](https://www.npmjs.com/package/drawing-axi)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

A command-line tool that lets AI agents read CAD drawings saved as PDF: the layers, the labels, the scale, the length of pipe on each layer by size, riser tags, symbols, the legend and floor areas. It is built for quantity takeoff: turning a plumbing, fire or drainage plan into the rows of a bill of quantities.

A PDF plotted from a CAD program keeps much more than a picture. It keeps the drawing's named layers, one per system. It keeps every label as hidden text with its position. A text extractor and a rendered image show neither, so an agent that reads the sheet that way measures by colour and counts by eye. drawing-axi reads what the file really holds.

drawing-axi is an AXI, an [agent experience interface](https://axi.md). Every command:
- prints compact [TOON](https://github.com/toon-format/toon) text on stdout, bounded in size;
- refuses bad input and says exactly what is wrong;
- ends with hints for the next command, as a TOON list, so the whole output decodes as one document;
- reads one local file and never uses the network.

It was built to run inside Comis, and it also works on its own.

> **Status:** early development (0.x). Checked against eight sheets from one design office, where every measured system was within 10% of a person's takeoff. Drawings from other offices may keep less in the file; `drawing-axi info` says what a sheet holds before you rely on it. A takeoff made with this tool is a draft for a person to check, not a signed bill.

## Requirements

- Node.js 22.18 or later.
- Drawings plotted to PDF from the CAD file (vector PDF), one sheet a page; a file that joins several sheets works too, `--page` picks one. A scan or a photo holds no lines to measure, and the tool says so. So does a print of the drawing through a PDF printer, where the drawing becomes picture tiles under a few real lines such as the column grid: `info` says how much of the page pictures cover, `measure` warns, and `render` draws the pictures, so you can read them: `--zoom` gives a crop at the detail they hold, and a coarse picture lists the regions (`tiles`) that read them at that detail. It draws JPEG pictures and plain grey, colour and palette pixels; a picture in another format (fax, JBIG2, JPEG 2000) stays a crossed box.

## Install

```sh
npm install -g drawing-axi
```

Each release is published from GitHub Actions with [npm provenance](https://docs.npmjs.com/generating-provenance-statements), so you can check that it was built from this repository. To run from source instead, see [Development](#development).

## Usage

```text
drawing-axi                               home view: the PDF drawings in this folder
drawing-axi info <file.pdf>               what a sheet holds: size, scale, layers, labels, what is missing
drawing-axi summary <file.pdf> --out f.png --save f.json
                                          one look: the scale and its check, each legend system measured,
                                          colours the legend leaves out, symbol kinds, named rooms, and checks
drawing-axi summary <file.pdf> --xlsx f.xlsx
                                          the same tables as a workbook, every row: systems, rooms, symbols, checks
drawing-axi scale <file.pdf>              the scale and how it was found
drawing-axi legend <file.pdf>             legend lines paired with the layer and colour of their samples
drawing-axi layers <file.pdf>             layers with the length of straight runs drawn on each
drawing-axi layers <file.pdf> --split --by style
                                          one row per colour, line width and dash: a sheet in greys
drawing-axi layers <file.pdf> --by fill   band pipes by colour; a colour the legend does not show, with its length by size and its labels;
                                          walls drawn as knock-outs, named apart from the pipes
drawing-axi labels <file.pdf>             the text on the sheet: legend, notes, sizes
drawing-axi labels <file.pdf> --count 'FD|F.D.' --save counts.json
                                          labels of one text, once a place, by the size in their tag frame,
                                          for bill --counts; near lists other spellings, not counted
drawing-axi tags <file.pdf> --save tags.json
                                          riser tags by series, size and frame, with the legend line of their frame,
                                          and risers written as one label (UP, DN); for bill --counts
drawing-axi runs <file.pdf> --layer L     the straight runs on chosen layers, with their ends
drawing-axi measure <file.pdf> --group name=LAYER[+LAYER]...
                                          run length by group and pipe size
drawing-axi measure <file.pdf> --bands    every band pipe colour, in the legend or not, by size
drawing-axi symbols <file.pdf> --layer L  symbols counted by shape (circle with rays, star, octagon...), size and make-up;
                                          a symbol with a tag or fitting attached counts in its kind, odd sizes are candidates;
                                          near_labels gives the labels written beside each kind, such as a type K=8.0
drawing-axi symbols <file.pdf> --by style
                                          shape kinds in every line style, and a symbol drawn in several styles
                                          at one centre once; add --region to one box
drawing-axi symbols <file.pdf> --by style --kinds-out kinds.png [--key x0,y0,x1,y1]
                                          also one picture of the key and a place of each kind, to name them in one look
drawing-axi area <file.pdf>               gross floor area from the walls' outline, voids taken off for a net area,
                                          and each named room, inside its walls and to the wall centre lines
drawing-axi area <file.pdf> --layer L --out f.png
                                          the walls named, and the outline drawn over them
drawing-axi overlap <general.pdf> <detail.pdf>...
                                          place detail sheets on the general sheet; net the pipe drawn on both
drawing-axi bill [floor=]f.json... --overlap o.json --xlsx bill.xlsx
                                          one bill workbook for a set of sheets, from their saved summaries:
                                          rows per floor, system and size, coverage, unassigned colours, gaps
drawing-axi bill ... --storeys '6-9=4' --sheet 'Risks=risks.csv'
                                          a building Summary counting a typical floor for its storeys,
                                          and any other sheet the owner asks for, from a CSV
drawing-axi bill ... --rooms              a Rooms sheet: each named room per floor and for the building
drawing-axi bill ... --ask-over 5        the answer: totals, and a question on each colour, tag series and
                                          storey left open, also kept in the workbook under its stamp
drawing-axi bill --check bill.xlsx        pass if a workbook still holds the cells bill or summary --xlsx wrote,
                                          else which sheet is missing, added or changed
drawing-axi render <file.pdf> --out f.png a PNG preview of chosen layers and area, with their fills and the page's pictures
drawing-axi render <file.pdf> --region x0,y0,x1,y1 --zoom 2 --out f.png
                                          a sharp crop: 2 pixels a sheet point, to read part of a scanned schematic
drawing-axi edit <file.pdf> --ops ops.json --out new.pdf --check
                                          change labels, pipe widths, lines, arrows, clouds and comments
drawing-axi help <command>                flags and saved JSON shape for one command
drawing-axi help --all                    detailed help for every command in one call
```

Positions are `x,y` in points from the top-left corner of the sheet, x to the right and y down. 72 points are one inch on paper.

PNG previews preserve the region's aspect ratio within 1568 pixels on the long side. Use `--width` for a smaller image or `--out f.svg` for an SVG export. `--zoom <n>` instead of `--width` draws n pixels a sheet point, for a region small enough to fit. PNG text in `--labels` and `--grid` uses installed fonts.

For commands with `--save`, the `saved_json` section of help lists the fields and types for each saved file. A `?` marks a field that can be absent.

### Editing a drawing

`edit` changes one page and writes a new file; it never replaces one. The operations file is a JSON list, or `{"ops": [...]}`. Places are sheet points, as `labels --each`, `runs` and `render --grid` print them; a region is a box `[x0, y0, x1, y1]` or a polygon of points, such as a revision cloud's corners.

| Operation | What it does |
| --- | --- |
| `{"op": "set_text", "at": [x, y], "text": "Ø160", "value": "Ø250"}` | Rewrites the font label whose centre is within 1.5 points of `at`, in its own font, size and place. `text` guards against the wrong label. Copies drawn on top of each other change together. An empty `value` removes the label, and the re-read checks that none of it is left. Stroke-font text and comments are refused: their letters are drawn lines |
| `{"op": "add_text", "at": [x, y], "value": "Ø250", "like": [x, y]}` | A new label centred at `at`, in the font, size, colour and direction of the label at `like`. A reflected label is copied without that reflection, so the new letters are not mirrored |
| `{"op": "restyle_run", "at": [x, y], "diameter_mm": 250, "scale": "1:100", "region": ...}` | Sets the distance between a pipe's two outlines (drawn as two parallel lines) to a diameter at scale, or to `width_pt`. `at` is a point between the outlines; `color` and `layer` narrow the search. Both outlines move out from the middle, and lines that end on an outline, such as branches, stay joined. A circular bend stays an arc: each outline moves out from the middle, and the straight run past the bend moves with it. With `region`, only the part inside the polygon changes, split at its edge, including a bend the edge cuts, and the re-read checks that the outside still has the old width |
| `{"op": "delete_run", "from": [x, y], "to": [x, y]}` | Deletes the ink along a run as `runs` prints it. Naming one side of a pipe also deletes the other outline when it is the only parallel line of the same style within 8 pt that covers the stretch, and the short caps that close the two ends. That is the reach `runs` uses to call two edges one pipe, so a long line in a bundle keeps its neighbours. A short symbol the run passes under stays, and both outlines still go. The centre line `runs` prints has no ink of its own; naming it deletes both edges. `at` deletes both outlines of a pipe and those caps. `region` deletes only the ink inside the polygon, split at its edge, and the re-read checks that the run outside it is still drawn. A line added in the same edit may cross or meet the run |
| `{"op": "reroute", "from": [x, y], "to": [x, y], "points": [[x, y], ...], "region": ...}` | Replaces a run with a new path in one operation: deletes the old run as `delete_run` does, and draws the new centre in `points` as `add_polyline` does. `like` copies the colour, stroke, dash and outline gap of a point on the old run; omit it to copy the run being replaced. A bend is an arc of radius half that gap. `width_pt`, `dash_pt` and `gap_pt` override a copied value. `region` removes only the old ink inside the polygon |
| `{"op": "add_polyline", "points": [[x, y], ...], "color": "#ff0000", "width_pt": 0.5}` | Draws a line. `width_pt` is the stroke. `gap_pt` draws both outlines of a pipe that far apart, with `points` on the centre, and a bend is an arc of radius half that gap. `closed` and `dash_pt` are optional. `like: [x, y]` copies the colour, stroke width, dash and outline gap of the run at that point (on the line, or between the two outlines of a pipe). A value you also set is used instead of the copied one |
| `{"op": "add_arrow", "at": [x, y], "like": [x, y]}` | A flow arrow whose tip is at `at`, in the direction, size and style of the arrow at `like`. `like` is a point on a short triangular head, filled or drawn as two strokes. `along` instead of `at` puts the tip on the run through that point (on the line, or between a pipe's outlines) and points it along the run, the same way the copied arrow points |
| `{"op": "add_cloud", "region": [x0, y0, x1, y1], "color": "#ff0000"}` | Draws a revision cloud around a box or polygon (`points`) |
| `{"op": "delete_markup", "color": "#ff0000", "region": [x0, y0, x1, y1]}` | Removes a reviewer's markup drawn in one colour: the stroked ink of that colour inside the region, such as a revision cloud, split at the region's edge; each label in a real font whose letters are all that colour and whose centre lies inside, such as the cloud's note; and the comments of that colour there. Both fields are required. Ink, text and comments in other colours stay. It is refused when nothing of the colour lies in the region |
| `{"op": "highlight_text", "at": [x, y], "text": "Ø250", "color": "#fff066"}` | Puts a highlight comment over the label at `at`, with its own look so every viewer shows it, blended under the letters. A label a `set_text` in the same edit rewrites is highlighted at its new length, and `text` may name the old text or the new. `color` is optional, a pale yellow by default |
| `{"op": "remove_annotations", "subtype": ["Polygon", "Ink"], "color": "#ff0000", "region": ...}` | Removes comments: clouds, highlights, ink, notes and their pop-ups. Every filter is optional. The text a CAD program keeps for its stroke fonts is never removed |

New ink and text in a colour the drawing already uses are written with the drawing's own colour operands, such as `0 0.58 0.24 RG`, so a copy reads back exactly that colour; only a colour the drawing does not use goes through its 8-bit value. The new file is written as one clean revision: what was removed is gone from the file, not hidden. It is read again before it is kept, and compared with the source: every stroke, fill, label and comment that no operation names must be unchanged, and each change must be found where it was asked, such as the new width measured across the pipe. Anything else and no file is written.

A label, ink or a pipe inside a reused block (a form XObject) is edited too. A block the file draws once, and that no other object names, is changed where it is. A block drawn more than once, whether twice on the page, on another page, inside a block drawn twice or as a comment's look, is copied for the one drawing being edited: the copy takes the change, and only that drawing's `Do` is pointed at it, through a new name in the resources it is read with, so every other drawing keeps the old block. A block inside a block is copied level by level, from the first level drawn more than once down. The re-read checks the other drawings as it checks all ink. An edit is refused only where no copy can be made: when the page's content is shared with another page, or the page is not an object of its own in the file.

`--check` adds a `check` to that result, and `--save` writes the same record as JSON. For each region an operation names, and for each revision cloud, `check` lists the labels whose text changed (the old text and the new), the pipes whose outline gap changed (the old gap and the new, in points), the lines added and deleted, and the flow arrows added. `outside` lists any of those that fall in no named region or cloud. `summary` is `none` when that place has no such change. A removed label has new text `none`, and an added label has old text `none`. A curve, such as a cloud, is one line, with `points` the number of vertices. A line that only crosses another does not count as that line, so a reroute still lists each outline it removed and each straight run it added. An arrow gives `from` (the middle of its base), `to` (its tip), its length and width in points, and whether it is filled. This is enough to confirm an edit without rendering it. The file is still kept only when the re-read matches; `--check` does not replace that.

A restyled pipe is kept when the measured gap is within 0.05 pt, or within 2% of the asked width, or within half the outline's stroke, whichever is largest. A jointed run reads a little narrow of the outlines that were written, and the refusal states the measured gap and that allowance. The re-read still refuses a delete when that run's own ink is still there. Ink of a different run that the delete did not take may lie in the same corridor. A pipe drawn as two lines stays two lines: restyle moves both outlines and keeps a circular bend as an arc, a delete of one edge or of the centre removes the pair over that stretch, and `gap_pt` draws the pair back at the same spacing, with an arc of radius half the gap at each bend. `reroute` is that delete and the new path in one operation. `like` on `add_polyline` is the same copy. `add_arrow` copies a flow arrow onto that run, or onto a point, in the copied arrow's size and style.
With a region, a restyle or a delete changes only the part of the run inside the polygon, split at the boundary, and the re-read checks the outside as well.

### One look first

An architectural caption such as `1/8" = 1'-0"` gives a scale of `1:96`. Lengths are reported in metres.

On a sheet with multiple stated scales, pipe lengths carry a `scale_warning` in the CLI, saved JSON and summary workbook. Isolate one view with `measure --region` or exclude an enlarged detail with `--exclude` before using the total. `summary` does this itself where it can tell the views apart, and lists each such view under `views` with its own figures. A view whose caption names a detail or section, in its own text or in the title written just above a separate ratio such as `SECTION A` over ` 1 : 25`, is an enlargement of part of the plan: its lengths, symbols and floor are left out of every total. A view captioned at another scale that names neither is a second plan: its lengths, symbols and floor are read at its own scale and added to the sheet's, and the total and the area say `includes a second plan at 1:N`. The warning then stays off, in the answer, the workbook and `summary`'s saved JSON. That JSON lists a second plan's runs with the plan's own, each with its `scale` and a `note`; a detail is listed only under `views`. When a caption cannot be matched to one view, the warning stays and the total is marked provisional. `--scale` fixes the plan's ratio and still tells the views apart, so a detail is not added back at the plan's scale.

Takeoffs use the layers visible in the default PDF view. For an archived revision, `layers`, `runs` and `measure` accept `--include-off`.

`summary` runs the reading commands on one read of the sheet and puts their figures side by side: the scale and whether a scale bar confirms it, each legend line measured in its colour with the legend box left out, every other colour that carries runs, the symbol kinds with the legend caption each one matches, and the rooms the sheet names, with the symbols in each. A system takes the legend caption as its name, without the invisible characters some exports write into text, such as a soft hyphen or a direction mark. Only what the legend names is a system: a legend line in its layer and colour, or a band pipe in a colour a filled-swatch legend names. A colour the legend does not name is no evidence of one, since walls, furniture and notes are drawn in colour too. `systems`, `sizes`, `runs`, each view's `length_m`, the headline length and the workbook's total count legend systems alone. Every other colour is listed under `unassigned` with `legend: false`, its length, its share of the measured length, the first three labels along it, `labels_name` and, when a legend sample on another layer has its colour, `legend_colour_of`; none of it is added to a total. A grey or black layer of the sheet's own that no legend line names is listed too, by name in a `layer` column, when at least half its runs are drawn in a pipe width: the width a legend system is mostly drawn in, where the legend's systems hold more ink than the grey and black layers in no system. Grey and black are what offices draw walls, furniture and text in, so a sheet that draws those in its pipes' width lists no layer; `--list-layer <layer>`, repeatable, lists one whatever its width, and a `look` check names one with no runs. Lines in grey or black on no layer are never listed. `labels_name` is the system a band colour's own labels name, as `layers --by fill` gives it in `named`, such as `SAN, 2 of 2 labels`, or `-` when no label names one or they disagree: evidence for filing the colour, not an assignment. `totals` gives `assigned`, `unassigned` and `unassigned_share_pct`. When there is unassigned length, the headline and the `unassigned_note` line say so, and the note names each colour `bill` would file by its own labels on this sheet alone (`bill files #rrggbb as W1 by 5 of 6 labels`, or `… by 3 of 4 labels naming its legend row`), by the rule `bill` uses, and a sheet whose legend names none of its colours says `no legend system measured`. The answer shows the three longest unassigned colours, and `--save`, `--full` and the workbook's `Unassigned` sheet hold them all. `--save` adds to each unassigned row `run_labels`, every size label lying along its runs on the sheet, a second plan's too, with how many places write it (`{label, labels}`, the most written first; worded ones such as `cold water Ø32` too, whether or not they sized a run), and `labelled_m`, the length of its runs a size label lies along: what `bill` files the colour by. One `measure` takes at most 60 colours: every legend system first, then the other colours with the longest runs; on a sheet with more, the `colours measured` check reads `look` and names each colour left out, with its length. Then it checks them as a takeoff does. Each check is `pass`, `fail`, `look` (look at the picture) or `unchecked` (the sheet gives nothing to check against), and one that does not pass names the command that settles it. A legend of filled swatches admits only swatches, and plan labels and lines that happen to sit by it are no rows: a parking mark the swatch's length beside its label, a plan note on a row beyond its caption, or a label off the page. A legend whose samples are small pictures of a pipe, as some exports of a sheet with no layers draw them, is read too: each picture is a swatch in the sheet's ink nearest its one colour. On a sheet that keeps no layers, a grey or black line is no legend sample, and a column of rows lying among the plan's walls and pipes is passed over for one apart from the plan, unless at least half its captions name what a system carries. `--out` writes a picture of the whole sheet with labels and a grid; `--save` keeps every row, the runs and the symbol places.

`--exclude <x0,y0,x1,y1>`, repeatable, leaves a box out of every length, symbol and floor area `summary` reads, as `measure --exclude` does: a run counts where its middle lies outside every box. Use it for a key plan, title block or legend drawn on the pipe layers or in their colours, with the box read off `--out` or `render --grid`. The legend is still read wherever it lies, with its samples. A view at another scale whose middle lies in a box is not read. The answer's `excluded` line names the boxes, and `excluded_pipe` says how much of the sheet's measured pipe they hold (`8 m of the sheet's 120 m of measured pipe (7%)`), measured again without them. When they leave less than 1 m, it says the boxes leave out the whole drawing: `bill` then takes counts for the floor but no metres from `--rows`. The saved summary keeps the boxes as `excluded` and the metres as `excluded_m` under its seal, and the workbook's `Drawing` sheet lists them as `left out`. Run `summary --exclude` again rather than editing the saved JSON, which `bill` would refuse.

`summary` says how much measured pipe lies outside the sheet's main view, in its title strip or margin, where a key plan or a level list is drawn. The main view is the inside of the frame, less a title strip that a solid line across the whole sheet, frame to frame and crossed by no measured run, sets apart within 30% of an edge ([design](docs/drawing-axi-design.md), Main view). A part outside it with 1 m or more of runs is named in the headline (`7 m outside the main view (a key plan or title area?)`), in a `main view` check, and in the `outside_view` line, with its box and each colour's metres: `… 7 m in the bottom part, box 20,760,1171,842 (Cold water 4 m; Hot water 3 m). A key plan or title area? Exclude it with --exclude 20,760,1171,842, or confirm it is drawing with --main-view 20,20,1171,842`. Nothing it lists leaves a total. `--main-view <x0,y0,x1,y1>` gives the main view instead of reading it: the box the line names is the view widened to take in the parts listed, so passing it confirms them as drawing, and nothing is listed. It is also the override for a sheet whose frame is not read: a title block drawn as a box in one corner sets no strip apart, and a sheet with no frame lists nothing. The save keeps `main_view` (`{box, basis}` or null), and for a sheet with pipe outside, `outside_view` (`{side, box, length_m, groups}`) and `outside_note`. `bill` repeats the line on `Coverage` and in its `main view` check until the box is excluded or confirmed.

A legend `legend` does not confirm makes no system. The headline reads `legend not confirmed (N candidate lines): no system measured`, the rows are listed under `legend_candidates` with their box, every colour is under `unassigned`, no box is left out for them, and the `legend` check fails with the score and the doubts. `--legend <x0,y0,x1,y1>` reads the legend in that box, every row as drawn, as `legend --region` does, and makes the systems from it: give it the box round the legend after a look with `render`, when the legend found is not confirmed or none is found. The saved summary adds `legend_given`, and for a legend not confirmed `legend_confirmed: false`, `legend_candidates` and `legend_candidates_box`.

When the legend is not on the sheet, as when a set keys every plan on one symbols sheet, or names a system the sheet's legend does not, name the systems yourself. Nothing names a system from a layer's name unless you ask:

- `--system '<name>=<selector>'`, repeatable, measures what the selector takes as a system of that name, in the grammar of `measure --group`: layers joined by `+`, each `LAYER`, `LAYER@#rrggbb` or a `layers --by style` row such as `'P-DRN@#000000 w0.35 dash6-3'`. A name given twice takes both selectors. A layer the plan does not have is refused (`code: unknown_layer`).
- `--legend-from <pdf[:page]>` reads the legend on another sheet (page 1 unless the number after the last colon says otherwise) as `legend` reads a whole sheet, with stroke-font and font text. A legend's captions lie on one side of their samples, so a caption on the other side from most, such as a general note, is set aside. Each row's sample is the line drawn level along it: the layer, colour, width and dash with the most length there, the layer the legend paired kept while it holds at least half of that, since a code lettered in strokes on the line holds far less. A row with under 4 mm of level line is set aside. A row then names a plan system by its sample's layer name, exactly or in another case when only one layer matches; the layer is taken in every colour, as a set's sheets may be plotted in other colours or grey part of a layer, unless the legend sheet draws that layer in other colours too. Rows that share a layer are told apart by dash, then width, and the plan must draw that style there. When no plan layer has the name, only a coloured sample matches, by colour and dash, then width, on exactly one plan layer: greys and black also draw walls, grids and text. Every other row makes no system and is listed with the reason. A caption marked unreliable, a stroke-font word that lost letters, names no row: the check gives each such row's layer and place, as `legend` does, to read on a render.

Such systems are measured and totalled as legend systems are, and each row gives `basis`: `flag`, `legend-from` or `legend` (`in_legend` is `no` for the first two). They add to the sheet's own legend, and stand beside one `legend` does not confirm, which still makes no system; a candidate's colour a named system takes is left to it, not listed as unassigned too: a legend line of the sheet, or an unassigned colour, whose line a named system takes is left to that system, and a legend-sheet row whose line a `--system` takes is left to the flag. The `named systems` check says what each rests on and lists every legend row that matched no plan line, every row set aside and every line left to another: `pass` when nothing is left out, `look` otherwise, and `fail` when a legend sheet names nothing on the plan and no `--system` is given. `named systems measured` fails for a named system under 1 m. The headline counts them (`2 systems 20 m (2 named by --system or --legend-from)`), the answer adds a `legend_from` line, and `--save` keeps `named_systems`: the flags, and the legend sheet's rows, matches and unmatched rows with their reasons, and `unread`, the rows whose caption is marked unreliable. `bill` takes them as any system. Without either flag, `summary` answers as before.

`summary` also names the storeys the sheet writes, so a bill can say which have no sheet. The `storeys` line gives them as ranges, such as `00-04, B1-B5, 5 Roof: 11 storeys at 20,650,46,720 (a level list, by its storey words); no elevation written beside them`, and `--save` keeps each as `storeys: {storey, id, at, elevation}` with `storey_groups: {box, how, storeys}`. They are read from every label on the page, also in a box `--exclude` leaves out, since a level list often stands in the title column. Two routes find them, in any layout:

- A storey label with an elevation beside it: on its line, either side, within 20 text heights (a table, a level list), or stacked within 2.5 text heights above or below it (a section). A label with a storey word, such as `Floor 3` or `קומה 3`, needs nothing more. A label that is only a number, or a number with a prefix such as `B2`, counts only among at least 3 such pairs of one prefix whose elevations run with the number as storeys do: up, or down for a below-ground prefix (`B1` over `B2`). A dimension or a tag beside a spot level on a plan does not.
- A level list with no elevations: a column of at least 6 storey labels, each at most 3 text heights below the one before, whose plain numbers run one way without repeats, with a storey word (`9 Roof`) or a below-ground prefix (`B2`) among them. A revision table or a schedule's item numbers carry neither, so they are no list.

The defaults, each a reading of how drawings are commonly written rather than of one office: a storey label is a number of up to 3 digits, with an optional prefix of up to 2 letters (`B2`, `L05`: `L` and `F` are dropped from its `id`, a minus reads as `B`), an optional suffix letter (`12A`) and an optional word before or after it; an elevation is a number with 2 or 3 decimals, signed, bracketed or after `EL`, `LEVEL` or `מפלס`; the storey words are English and Hebrew (`floor`, `level`, `storey`, `roof`, `tech`, `ground`, `basement`, `parking`, `mezzanine`, `קומה`, `מפלס`, `גג`, `טכני`, `קרקע`, `מרתף`, `חניון`, and a few more). `--storey-word <word>`, repeatable, adds a word, such as another language's. `--storey-box <x0,y0,x1,y1>` reads only that box, where a column of 3 storey labels needs no storey word: for a list the defaults miss. A sheet that names no storeys says nothing of them; a `--storey-box` with none in it says so.

The `tags_not_in_legend` line lists each tag series, as `tags` finds them on the plan outside the legend box and the boxes left out, that no label in or within 60 points of the legend box writes, such as `V: 2 tags (V1, V2) Ø110`. A legend writes a series when one of its labels holds the series' letters as a word or before a number (`V`, `V1`, `V-1`); a series with no letters of its own (numbers, numbers with a sub-number such as `3-1`, or a letter alone, as `tags` reads them in a frame), when it holds an identifier of that kind alone, as a sample tag. Such a series is named by its first tag. On a sheet with no legend box the line is `tags_unchecked`: no series is checked against a legend. The line names at most 6 series. These lines are printed whole on top of the answer's bound, so no system, symbol kind or room shown without them gives way. `--save` keeps every series as `tag_series: {series, code, count, ids, sizes, legend}`, `legend` being `true`, `false` or `null` when no legend was read.

```sh
drawing-axi summary plumbing.pdf --out plumbing.png --save plumbing.json
```

```text
summary: "1:100; 3 systems 93.5 m; 1 symbol kind; checks: 3 pass, 1 open"
scale: "1:100, 28.35 pt per m (stated ratio, refined by the scale bar)"
totals:
  assigned: 93.5
  unassigned: 0
  unassigned_share_pct: 0
systems[3]{system,length_m,runs,in_legend,selector}:
  Cold water,41,4,yes,(no layer)@#0040d9
  Hot water,28.5,4,yes,(no layer)@#d91a1a
  "Drainage (drawn to scale, 200 mm)",24,3,yes,(no layer)@#008c33
symbols[1]{shape,size,count,legend,style,first_at}:
  circle with cross,0.5 x 0.5 m,7,Floor drain,(no layer)@#008c33 w0.60 solid,"202,195"
checks[4]{check,result,detail}:
  scale,pass,"the scale bar's 5 m agrees with 1:100 within 0%"
  legend,pass,every colour with runs is one of the 3 legend lines
  "two edges, one pipe",pass,"3 runs of Drainage (drawn to scale, 200 mm) drawn as two parallel edges, as the legend sample is, measured once: on the centre line between the edges, carried on to the centre line of each run they meet"
  symbol shape,look,"the legend's Floor drain is a circle; the 7 on the plan in its style and size are circle with cross, first at 202,195: look at one of each in the picture before counting it as the legend's"
```

This is the made-up sheet in `test/fixtures/summary.ts`. On a crowded sheet the answer shows fewer symbol kinds and rooms rather than cut a field, says how many more `--save` holds, and keeps at least three systems. A sheet whose checks all pass needs no other command for these figures. A picture page says so and measures nothing. A sheet drawn only with filled shapes, with no stroked line, says that instead. It counts the walls read from them as `knockout_walls` and `wall_bands`, and gives the `area` and named `rooms` that `area` measures with those walls; no pipe length is measured there. Its `lines` check reads `look` when a floor is measured, and `fail` when the sheet states no scale, no filled shape reads as a wall, or the walls close no floor. The summary is a first look: the commands below measure with other groups, sizes, regions and settings.

#### The tables as a workbook

`--xlsx` writes the same tables to an Excel workbook, with every row, so a takeoff needs no script to build one. The answer adds the path and the sheets with their row counts:

```sh
drawing-axi summary zones.pdf --xlsx zones.xlsx
```

```text
workbook: /work/zones.xlsx
workbook_sheets: "Rooms 3, Symbols 2, Unassigned 1, Checks 2, Drawing 12"
```

| Sheet | Columns | Present when |
| --- | --- | --- |
| `Systems` | `system`, `length_m`, `runs`, `in_legend`, `selector` | the legend names systems |
| `Sizes` | `system`, `size`, `length_m`, `labelled_m` | labels give pipe sizes |
| `Views` | `view`, `length_m`, `systems`, `symbols`, `area_m2`, `box`, `caption`: a detail (out of the totals) or a second plan (in them), measured at its own scale | a caption marks a view at another scale |
| `Rooms` | `room`, `area_m2`, `centre_m2`, then a count for each symbol kind, such as `circle with rays 0.35 x 0.35 m` | the sheet names rooms |
| `Unassigned` | `selector`, `length_m`, `runs`, `share_pct`, `labels`, `legend_colour_of` (when a colour is also a legend sample's), `layer` (when a layer is listed), `legend`: colours and layers the legend does not name, in no total | there is such a colour or layer |
| `Symbols` | `shape`, `size`, `count`, `legend`, `style`, `first_at` | symbols are counted |
| `Checks` | `check`, `result`, `detail`, `next` (the command that settles it) | always |
| `Drawing` | `item`, `value`: the file, page, scale, sheet size and totals | always |

The first sheet is the systems, or the rooms when the legend names none. Lengths, areas and counts are number cells. A cell the summary shows as `-` is empty. `Rooms` gets a column for each of the first 12 symbol kinds found in rooms, most numerous first. Further kinds are added up in `other kinds`. Text is never written as a formula, so a label that starts with `=` stays text. `--xlsx` refuses a file that is already there; add `--force` to replace it. A picture page writes only `Checks` and `Drawing`. A sheet drawn only with filled shapes also writes `Rooms`, with `room`, `area_m2` and `centre_m2`, when `area` finds named rooms. The workbook carries the same stamp of its cells as a `bill` workbook, so `bill --check` tells it from one a script wrote.

#### A bill for a set of sheets

`bill` writes one workbook from the summaries several sheets saved, so a bill of a set needs no script either. Name each summary's floor before `=`; without one, its floor is its file name. `bill` takes each summary and overlap only as `--save` wrote it: the saved file ends with `sealed`, a hash of the rest, and a file without it, or changed after, is refused, also with `--force`. File a colour with `--assign`, add counts with `--rows`, give a typical floor `--storeys`, add other sheets with `--sheet`, and run `summary` again to change what it measures. Pass each floor's saved `overlap`, so pipe drawn on a placed detail and its general sheet counts once:

```sh
drawing-axi bill B1=b1-floor.json B1=b1-ceiling.json B2=b2.json --overlap b1-overlap.json --xlsx bill.xlsx
```

```text
summary: "bill of 2 floors from 3 sheets: 102 m in 3 systems, 16 m drawn on two sheets counted once; 18 m unassigned, in no total"
workbook: /work/bill.xlsx
workbook_sheets: "Bill 10, Coverage 4, Unassigned 3, Gaps 14"
set_total_m: 102
floors[2]{floor,sheets,length_m,counted_once_m,unassigned_m}:
  B1,2,84,16,18
  B2,1,18,0,0
```

| Sheet | Columns |
| --- | --- |
| `Bill` | `item`, `floor`, `description` (the legend's words), `size`, `unit`, `quantity`, `labelled_m`, `counted_once_m`, `unit_price` (empty), `total` (a formula), `sheet`, `basis`, `remarks` (how each size was found). Each floor ends with its total in metres and its priced total, and the set with both, all formulas. |
| `Coverage` | `floor`, `sheet`, `page`, `role`, `placed`, `sheet_m` (the legend's metres), `unassigned_m`, `general_m`, `detail_m`, `shared_m`, `net_m`, `check`; `by_labels_m` and `by_labels` (the metres the colours' own labels filed on the sheet, and per colour its metres, system and whether its labels gave a code or named a legend row) when a colour was filed by its labels; and `left_out`, `left_out_m` and `left_out_pct` (the boxes of `summary --exclude` and the share of the sheet's measured pipe they hold) when a summary left a box out; and `outside_main_view` (the summary's line for pipe outside the main view, until its box is excluded or confirmed) when a summary has one; `not_filed` (each label kind of the sheet no row files, with its count, or `pass`) with `--labels`; `heads` and `per_head_m` (the floor's heads and its bill metres per head, on its first row) when a floor has heads and pipe. The last row, `filing rules`, writes in its `check` cell the rules colours were filed by, each with its default: `filing: label words on (default on); labelled share 10% (default 10%); label runs 2 (default 2)`, a rule away from its default marked `, changed` |
| `Unassigned` | colours no legend names, by sheet, with their labels and the metres counted once; a last row adds up those not filed, in no total |
| `Gaps` | `floor`, `sheet`, `item`, `detail`, `next`: scales, settings, the layers of each system, unsized pipe, checks that did not pass, sheets with no lengths (`not measured`, with the page), fits, riser labels no `--counts` save counts, near spellings not counted, label kinds not filed, pipe per head outside `--head-range`, and gap rows from `--rows` |
| `Summary` | with `--storeys` only, after `Bill`: `description`, `size`, `unit`, `quantity` (a formula on the `Bill` cells, such as `'Bill'!F12*4+'Bill'!F30`), `floors` (such as `B1; 6-9 ×4`), `unit_price` (empty), `total` (a formula); a last row adds up the building's metres |
| `Rooms` | whenever a summary names a room, unless `--no-rooms`, or with `--rooms` or `--room-names`: `floor`, `room`, `count`, `storeys`, `building` (a formula, count times storeys), `sheet`, `remarks`; then a row a room for `all floors`. In no total. |

A detail `overlap` places, sharing 10% or more of its length with the general sheet, is the same pipe drawn again: its shared metres leave the row of the size it was measured at, matched run by run, or a row of their own, `drawn on both sheets, counted once`, when no saved run holds them. A detail whose fit scale is within 2% of 1, a view of the floor at the general sheet's scale such as its ceiling, is netted so too, however little it shares: the runs on both are drawn twice. The head line `same_scale_views` names each such view sharing under 10%, with its floor and the metres it takes off the rows, and the floor's `counted_once_m` holds them. A detail at another scale sharing under 10% shows other pipe, and its rows stay apart. The `coverage` check fails when a floor has several sheets and an overlap does not place each one: the bill is still written, each sheet counted whole, and `Gaps` says which. Each floor's sheets are netted on that floor's general sheet: the first general sheet of the floor's overlaps that no overlap of the floor nets as a detail. The check also fails for a detail netted on another floor's general sheet (role `detail, on another floor`: `b1-part.pdf (B1) is netted on b2-ceiling.pdf (B2). Net every sheet of B1 in one overlap with B1's general sheet.`) and for the general sheet of a second overlap of one floor (role `general, not netted`), since neither is laid on the floor's general sheet and pipe drawn on both counts twice. A sheet that is a detail of the floor's general sheet and the general sheet of a further overlap of the same floor passes. Name sheets netted together with one floor; when a floor's general sheet comes after its other sheets were measured, run `overlap` again with every sheet of the floor. `--assign '<key>=<system>'` files an unassigned colour or layer under that system: the key is `#rrggbb`, or a layer as `measure --group` takes it (`LAYER`, `LAYER@#rrggbb`, a line style such as `LAYER@#rrggbb w0.70 solid`) or a summary's `selector`. A key no summary given lists under `unassigned` is refused. Without it, `bill` files a colour the legend leaves out by its own labels across the set, as `--assign` would, on every floor. A riser tag (`UP`, `DN`) does not count. A colour is filed:
- by the labels shown beside it (the summary's `labels`, pooled over the summaries given), as before: when the list is whole and two or more of them are pipe labels (a code, then a size, such as `CW-P2-Ø40` and `CW-P2 ⌀32`) all giving one code, under that code;
- else by every size label lying along its runs, anywhere on each sheet (`run_labels` in the summary's `unassigned` rows), pooled over all the summaries given, so a companion sheet's labels count for a colour a ceiling sheet draws unlabelled: by code, as above, or by the legend's words, when two or more labels name one legend row and none names another, under that row's system. A label names a row when it holds the row's distinguishing words in order, other words between allowed, such as `cold water riser 3/4"` for `Cold water pipe`. A row's distinguishing words are its caption's words less those more than half the sheet's legend rows share, such as `pipe`, compared after the same folds as `labels --count` (case, final letter forms, quote marks), in any script; a word is never stemmed or translated, so `water` does not name `waters`. When a label names two rows and one's words hold the other's, such as `water` and `hot water`, it names the fuller one. No vocabulary is built in: the words are the legend's own. `--label-words off` files no colour by words.

Filed by its whole list, a size label must lie along at least `--labelled-share` percent of the colour's length over the set (`labelled_m` over `length_m`), default 10: the whole list reaches labels anywhere along a colour, so a background or wall colour that crosses a few labelled pipes holds a handful of them over a kilometre or more, while a colour filed rightly carries them along much of its length. The default was set from two offices' sheets: on both, every colour the whole list filed rightly had over twice the default, and each background colour it would have filed had under half of it. The labels shown beside a colour are not guarded: they are the labels its own runs were sized by, and a colour they file stays filed as before. Another office's drawings may need another share: `--labelled-share <pct>` sets it, and `0` files whatever the share. Either way, a colour is filed by its labels only when they lie on at least `--min-label-runs` of its runs over the set, default 2 (`label_runs` in the summary's `unassigned` rows gives the labels of each labelled run; two labels on one run are one run): one run with a label, or two labels on one short run, reads as well for a continuation of another floor's pipe, or a pipe crossing a labelled one, as for the system named, so the owner is asked whatever the colour's share (`One labelled run: ... Include it in <system>?`). An office that labels every short run can give `--min-label-runs 1`. The same question goes to a colour whose `labels_name` (the system `layers --by fill` read its labels to name, such as `Cold water, 1 of 1 label`) rests on fewer runs than the rule, though bill would not have filed it, since that name is what a worker would file it by. A summary saved before `label_runs` counts the places its labels are written instead. A colour whose whole list names no legend row, names two rows or codes, names a row with a single label, lies along too little of it, lies on too few runs, or comes from a summary that cut its list short (saved before `run_labels`; save it again) stays unassigned, and the answer lists it with its evidence. The head line `assigned_by_labels` names each colour filed, its system and up to three labels; `Coverage` shows the metres filed so on each sheet, per colour, apart from the legend's; and the `bill total` check says `filed with --assign or by their labels`. `--rows rows.csv` adds rows the summaries do not hold, such as counts, tags and vertical runs: its first line names the columns, from `floor`, `description`, `size`, `unit`, `quantity`, `labelled_m`, `sheet`, `basis`, `remarks`, `item`, and `to` (`bill`, or `gaps` for a gap row with `detail` and `next`). A row in metres joins its floor's total. A floor's lengths come from its summaries: a row in metres for a floor a summary measures is refused, unless its `basis` starts `vertical` (a riser or stack height) or `stated` (a length written on the sheet), or `אנכי`, `נקוב`. File a colour or layer the summaries list with `--assign`, rather than measuring it apart. `--lang he` writes the headers and notes in Hebrew, right to left. `--units ft` writes the workbook's tables and the printed `answer` in feet, as offices that draw in feet and inches price pipe: a pipe row's unit is `LF` and its quantity in linear feet, columns named in metres are named in feet (`length_ft`, `counted_once_ft`), and the totals sum by `LF`; counted rows stay `each`. `summary --units ft` shows lengths in feet and areas in square feet (`area_sf`, `SF`). Saved files, and the answer the workbook keeps under its stamp, stay in metres either way (their keys say `_m`), so one set of summaries makes a bill in either unit. A file of several pages takes one summary a page (`summary --page`), and each is its own sheet. A picture-only page adds nothing to any total: `Gaps` lists it as `not measured`. The answer checks that the rows add up to the summaries' assigned totals, less what is counted once.

A typical floor's sheets often stand for several storeys. `--storeys '<floor>=<n>'`, once a floor, keeps that floor's `Bill` rows per storey and says so on its total row (`per storey; the Summary counts this floor n times`), and adds a `Summary` sheet: each item (description, size and unit) once for the building, its quantity a formula on the `Bill` cells with the typical floor counted n times. The answer adds `building_total_m` and a `storeys` column; `set_total_m` and the `bill total` check stay per storey. A floor that no summary or `--rows` row has, or a count that is not a whole number from 1, is refused. A floor named as a range of storeys, such as `6-9`, `05-12` or `Floor 13-23` (with a hyphen, en or em dash), counts end − start + 1 storeys unless `--storeys` names it: the head line `storeys_from_floor_names` lists them, such as `6-9=4, 05-12=8`, and `--storeys` may raise that count but not lower it: `--storeys '6-9=1'` is refused, since a sheet that stands for one storey is named by that storey, not by a range. A number with a letter, digit or dash right before it, such as `B1-B5`, `L6-9` or `A-101-102`, is not a range.

Fixtures, boxes and tags marked by a written text, such as `FD`, `CO` or a riser tag `R1`, are counted by `labels --count` and priced by `bill --counts`, so a worker never counts labels in a script:

```sh
drawing-axi labels b1.pdf --count 'FD|F.D.' --count CO --count R1 --save b1-counts.json
drawing-axi bill B1=b1.json --counts B1=b1-counts.json --xlsx bill.xlsx
```

`labels --count '<text>'`, once a text, counts the labels whose whole text is that text, never a label marked unreliable (`not_counted` says how many), compared in a way that never changes a word, in any script: after trimming, NFKC and lower case, without invisible format characters such as a soft hyphen or a direction mark, without quote marks (`'`, `"`, the Hebrew geresh and gershayim, straight or curly), with a final letter form read as its letter (Hebrew final kaf, mem, nun, pe and tsadi, Greek final sigma; NFKC reads Arabic positional forms so) and spaces run together. Digits and every other letter count: `R1` and `R2` are different items. Case is folded only in a text with two letters in a row: a code of single letters, such as `C` or `c1`, keeps its case, since tags of one letter can differ by it and a stray letter is common (give `--count 'C|c'` to count both; one that differs only so is listed in `near`). `--exact` compares the text as written, after trimming and NFC only, for a sheet where case or a quote mark tells items apart. A label that counts for no text, and equals one once digits are dropped, or is one edit from one with digits dropped, case aside (from four characters, since shorter codes are one edit from many others), is another spelling: `near` lists it with its count and first place, the summary line says `N near spellings not counted`, and the saved file keeps every place. It is never counted; when it names the same item, add it as a variant. When a counted label is spelt otherwise than asked (case, a quote mark, a final form), `variants` lists every spelling counted with its count. Other spellings of one thing follow after `|`, such as `'FD|F.D.'`, and count in its row under the first. A text given twice is refused. Every source is read (stroke-font text, font text and comments) unless `--source` names one, inside `--region` and outside `--exclude`. A label in the sheet's legend box (the box `legend` and `summary` find, 10 points round the legend's captions and samples, when the legend is confirmed) is the legend's sample and is left out, unless the legend reads it as a caption; the head line `legend_box` says how many, and `--keep-legend` counts them. With `--region`, the head line `outside_region` says how many more of each text lie on the rest of the sheet (`FD: 3 more outside the region`), so a region never drops labels unseen. Labels of one text within 1 mm on paper are one drawn twice and count once. A label inside a tag frame, a closed outline that holds its whole box and is at most four times its text height and 15 mm across, not on a referenced file's layer, takes the pipe size written in that frame nearest it, such as `Ø110` under `R1` in one circle; the rows are per text and size, unsized last. A text no label reads is a row of 0, named in `not_found`. `--count` takes no `--each`, `--sizes` or `--match`. `--save` writes each row with its variants (those asked, then any other spelling counted), size, count and places, `near` with every place, and the legend box and the labels left out in it (`left_out`), sealed as `summary` seals its file. `labels --match` compares so too: a label matches when the pattern matches its text as written or as compared, and a label one edit from a plain pattern, digits dropped, is listed under `near` and not matched.

Tags are priced the same way, from a `tags --save`:

```sh
drawing-axi tags l3.pdf --save l3-tags.json
drawing-axi bill 3-7=l3.json --counts 3-7=l3-tags.json --xlsx bill.xlsx
```

`tags` pairs an identifier with the pipe size written under or over it (`R1` over `Ø110`). A letter alone (`C`) or a number with a sub-number (`3-2`) is an identifier only inside a frame it shares with its size; bare, such text is as often a grid line or a view. Each tag's `frame` is the closed outline round it, as plain geometry with no meaning built in: `circle`, `N corners` for straight sides square to the sheet, `N corners, turned D°` when no side is (a square on its corner is `4 corners, turned 45°`), `other outline`, or `none` with `--loose` (by default an id needs a frame: see Riser tags under What the numbers mean). The row's `legend` is the caption beside the legend sample of the same frame: an empty outline of that geometry, from half to three times the tag frame's size, with a caption on its row, in a column of two or more such samples (how a legend draws them); of samples in several columns, those of the longest column nearest the frame's size. A frame with no such sample is named in `no_legend`: read the legend, never guess what the tag is. A riser written as one label, a series, a pipe size and a direction word (`P-7 Ø4" UP/DN`), is a row of its own (`frame` `riser label`); the words are `UP`, `DN` and `DOWN` unless `--risers 'RISE|DROP'` gives the office's own, or `--risers none`. The word stands outside the size, so the `DN` of `DN 50` is no direction; a Latin word glued to a word of another script still counts. A label with two size pieces, as right-to-left text can split `Ø1 1/2"` into `1/2" 1Ø`, is not counted: `risers_unclear` says how many and where the first is, to read it off the sheet. The rows are per series, size and frame; `--full` adds the identifiers. `--save` writes the rows, every place, the legend samples and the risers, sealed.

`bill --counts '<floor>=<tags.json>'` adds a `Bill` row per series, size and frame on that floor, and one per riser series and size: unit each, `basis` `tags` (`תגים` with `--lang he`), described by the legend caption, the series and the frame (`RAIN LEADER: # tags, frame: circle`, `P-7 riser`). A sheet may give a `labels --count` save and a `tags` save. Netting through `--overlap` and storeys work as for counted labels: a range floor such as `3-7` counts each tag once per storey on the `Summary` sheet. A `tags --each` save, or one changed after `--save`, is refused.

`bill --counts '<floor>=<counts.json>'`, once a sheet and kind, adds a `Bill` row per text and size on each floor, unit each, `basis` `counted labels`, after the floor's pipe rows, with the sheets it comes from. A place in the legend box of the sheet's summary, or in a box the summary left out with `--exclude`, is a legend sample or what the owner left out, and is not counted; the row's `remarks` say how many, with those `labels --count` left out itself. A count saved with `--keep-legend` keeps the summary's legend box too. A label at the place of a caption the summary read as a legend line, with that caption's text, is no sample and counts: a callout on the plan beside the legend can be read so. Save the summary with `--exclude` round a symbol key the legend box does not reach. Two sheets of a floor are netted by position as their overlap nets pipe: a detail an `--overlap` nets is laid on its general sheet by the overlap's fit, and a label of the same text within 3 mm there of one already counted on the general sheet or a detail before it counts once (`remarks`: `2 drawn on two sheets, counted once`). Sheets of one floor that no overlap places on each other are each counted whole, and `Gaps` says so. A text with 0 on its floor is a row of 0 and a `Gaps` row that says to find its spelling with `labels --match` and add it as a variant. The rows are per storey like the floor's pipe, and the `Summary` sheet counts a typical floor's storeys. A counts file changed after `--save`, a sheet counted twice, or a sheet whose summary names another floor is refused. The answer adds a `counted` column, the `counted labels` check and the count to its summary line.

`bill` adds a `Rooms` sheet whenever a summary names a room (`--rooms` asks for it, `--no-rooms` leaves it out), in no total: each room name the summaries read, its count on each floor, and the building's count, the floor's count times its storeys. A room is a name `summary` read in a room `area` closed; the summary saves every place the sheet writes that name (`room_names`), so a room drawn again whose walls do not close is counted by its name all the same. Names in the legend box, in a box the summary left out or in a detail view are not counted, and one written twice within 1 mm is one. By default a name is a room when it holds a word of three letters or more and names no pipe size (`DN 75`, `Ø50`): codes such as a riser tag `R-2` or `ID3` are left out, and, with `--rooms` or `--room-names`, the head line `rooms_left_out` names them. A sheet that names rooms with short codes, such as `WC`, gives `--room-names 'WC|Bath'` instead: exactly those names, with a row on every floor, 0 where none is named. Two sheets of a floor are netted by position through their `--overlap`, as counted labels are; sheets of a floor that no overlap places on each other are each counted whole, with a `Gaps` row and a `look` check. A summary saved before `room_names` holds rooms but not where they are named: with `--rooms` it is refused, and without, `Gaps` names it (`rooms`: save it again). With `--rooms`, when no sheet names a room, the `rooms` check says so (`look`) and no sheet is written; without, no check and no sheet. With `--rooms` or `--room-names` the output lists `rooms` with `floor`, `room`, `count`, `storeys` and `building`; without, the Rooms sheet holds them and the `rooms` check names it, so the list does not push the answer down.

`bill` names what the sheets show and the bill does not file, each as a list or a `Gaps` row, never a change to a figure:

- Riser labels. `summary --save` keeps `risers`, each riser written as one label as `tags` reads it (a series, a size and a direction word: `UP`, `DN`, `DOWN`, or the office's own with `summary --risers '<word>|<word>'`), outside the legend box and the boxes left out, beside the tags of `tag_series`. A sheet whose risers and tags no `--counts` save of that sheet counts (a `tags` save counts them all; a `labels --count` save a riser label it names; a `--rows` row of the floor whose basis names tags, such as `counted tags` or `תגים`, is the worker's own count and covers the floor) adds them to one `Gaps` row per floor, `riser labels` (``5 riser labels (tags and one-label risers) counted by no --counts save; run `tags --save` and pass it``), with a `riser labels` check and one `note` in the answer for every floor (code `riser labels`).
- Near spellings. A `labels --count` save's `near` spellings that no `--counts` save of the floor counts, outside the legend box and the boxes left out, are a `Gaps` row per floor and spelling, `near spellings` (`'F.D' near 'FD' not counted (2)`), with a `near spellings` check. A spelling of fewer than two letters, or a label of another pipe size than the text counted (`CW Ø32` near `CW Ø25`), is no spelling of the item and is left out. The worker decides: when it names the same item, count it as a variant.
- Label kinds. `--labels '[<floor>=]<labels.json>'`, once a sheet, takes the sheet's `labels --save` (or `labels --each --save`), matched to its summary by file and page (`labels --save` keeps its page; a save without it is matched by its file, or its file and the floor given). A label kind is a text written at least `--kind-labels` times on the sheet, default 2 (an item drawn more than once is labelled at each place, a note or a title once), inside the summary's main view and outside its legend box and the boxes it left out (a title strip's revision notes and stamps are no kinds; `labels --save` keeps a text's first place, `--each` every place), with two letters in a row, at most 6 words and 40 characters, no pipe size (a size label sizes pipe) and no level mark such as `+12.30`. Coverage's `not_filed` lists each kind that is no counted text or variant of a `--counts` save, no system name or legend caption, names no legend row, is no room on the Rooms sheet, is in the description or remarks of no `--rows` row, and is not marked `--not-quantity '<text>=<reason>'`. `Gaps` has a `label kinds` row per sheet, the output a `label kinds` check, and the answer a `note` (`Not filed: ...`) and, for the kinds marked, `Not counted as quantities: <text> (<reason>)`. A labels save of a sheet no summary holds, and a `--not-quantity` text no labels save lists, are refused.
- Pipe per head. On a floor whose counted rows or `--rows` rows in each name a head (as a whole word: `head` or `heads`, and the Hebrew words for head, heads and a sprinkler head; not `sprinkler` or the Hebrew plural, which also name a sprinkler station or valve; `--heads '<word>|<word>'` gives the office's own, such as `--heads 'sprinkler'` where a head row reads `Pendent sprinkler`), Coverage gives the heads and the floor's bill metres per head, and a `pipe per head` check lists them. Outside `--head-range`, default `2-5` m (a sprinkler floor's takeoff usually lies within it), it is a `Gaps` row to check the pipe and the heads.
- Filing rules. Coverage's last row writes the rules colours were filed by (`--label-words`, `--labelled-share`, `--min-label-runs`) with their defaults. A rule away from its default is marked `, changed`, a `filing rules` check (`look`) names it, and the answer has a `note` (`bill filed colours by their labels with rules away from the defaults: ...`), so the answer says why. Leave them at their defaults unless a picture shows a run filed wrongly.

`--sheet '<title>=<sheet.csv>'`, once a sheet, adds another sheet the owner asks for, such as risks or open questions, after `Gaps`. The CSV's first line is its headers; a cell that is a plain number is written as a number, any other as text, so a cell that starts with `=` stays text. A title is 1 to 31 characters, without `: \ / ? * [ ]`, not the title of another `--sheet`, and not one of the bill's own sheets in its language (`Bill`, `Summary`, `Rooms`, `Coverage`, `Unassigned`, `Gaps`; with `--lang he`, their Hebrew titles): the refusal names them.

The workbook carries a stamp of its cells: the custom document property `drawing-axi-bill`, the first 32 hex digits of the SHA-256 of every cell value of every sheet, in order (each sheet's name, then each cell's place, kind and value, a formula cell by its formula), with `drawing-axi-bill-sheet-<n>` for each sheet and `drawing-axi-bill-by` naming the command. `summary --xlsx` stamps its workbook the same way. `drawing-axi bill --check <file.xlsx>`, on its own, reads a workbook back and says whether it still holds those cells, so a hand-in can refuse a workbook a script wrote or rewrote:

```sh
drawing-axi bill --check bill.xlsx
```

```text
check: pass
written_by: drawing-axi bill
workbook: /work/bill.xlsx
sheets: "Bill, Coverage, Unassigned, Gaps"
detail: every cell of its 4 sheets holds what `drawing-axi bill` wrote; formatting is not checked
```

Formatting is not in the stamp: a workbook whose widths or fonts were changed, or that another tool such as openpyxl saved again, passes. A changed value or formula, a sheet deleted, added, renamed or moved, or a workbook with no stamp fails with exit 1 and `code: not_bill`. The message and the fields `differs`, `missing`, `added`, `changed` and `reordered` say what differs, and `written_by` names the command whose workbook it was; the message ends with the route to change it, such as `run bill again with --rows, --sheet, --assign, --storeys or a summary saved with --exclude, and keep the workbook it writes unchanged`.

#### The answer

`bill` ends its output with an `answer` table, in the `--lang` language, that the worker gives the owner in its own words. It is never cut, and is printed on top of the output's 4,000-character bound, so the lines before it are cut and left out as they would be without it. The workbook keeps the same answer under its stamp, so a hand-in can check the answer given against it. Each row has a `kind`, `total`, `ask` or `note`, a `code` and its `text`:

- `total`: each floor's bill metres, per storey and times its storeys, then the building's total, a typical floor counted for its storeys.
- `ask`: each colour or layer in no system and no total that holds over `--ask-over` percent of a floor's bill metres on some floor, with its metres on each floor and up to three labels read beside it, asking the owner which system it is or whether it is not pipe. Its code is the colour, `#rrggbb`, or `layer@#rrggbb` for a colour on a layer of its own. A colour with labels along it that `bill` did not file by them is told with its evidence instead: up to six of its labels from every sheet, and why they did not file it, with the legend rows they name, or those sharing a word with them when they name none. Under the bar, such a colour is a `note` with the same evidence. The other colours under the bar are summed in one `note`, with their metres per floor. `--ask-over` defaults to 5: a colour of 5% of a floor's bill moves the floor's total by more than a takeoff's usual tolerance. It was tuned on one office's drawings, and a bill whose owner wants every colour asked about can give `--ask-over 0`.
- `ask`: each tag series a summary lists in `tag_series` that no sheet of the set has in its legend, with its tags and floors. Its code is the series' letters, or its first tag for a series of numbers.
- `ask`: each colour whose labels name a system but lie on fewer than `--min-label-runs` of its runs, whatever its share: `One labelled run: its labels lie on fewer than 2 of its runs. Include it in <system>?`.
- `note`: the label kinds no row files (`Not filed: ...`, code `not filed`) and those marked `--not-quantity` with their reasons (code `not a quantity`); the riser labels no `--counts` save counts, in one line with each floor's count (code `riser labels`); and the filing rules away from their defaults (code `filing rules`).
- `ask`: the storeys the summaries' `storeys` name that no floor of the bill covers, as ranges, asking for their sheets. A floor covers the storeys its name holds: each number in it, and every storey of a range such as `3-7`, `L6-L9` or `B1-B3`. A `note` says when no sheet has a level list, or when a floor's name holds no storey number, so the list is not matched to it.

At most 20 asks of one kind are listed, then a `note` with how many more. The workbook keeps the answer as the custom document property `drawing-axi-answer`, JSON. Excel keeps a property's value to 255 characters, so a longer answer is written as `parts <n>`, with the parts in `drawing-axi-answer-1` to `drawing-axi-answer-<n>`, joined in that order. When the answer is there, the `drawing-axi-bill` stamp is the hash of the cells and then it, so `bill --check` fails a workbook whose answer was changed, added or removed (`answer: changed`). A passing check prints the answer's `building_total_m` and `must_ask`. The JSON (`schema: 1`):

| Key | Holds |
| --- | --- |
| `schema`, `lang` | `1`; `en` or `he` |
| `floors` | `{floor, total_m, storeys, building_m}` for each floor: its bill metres per storey, its storeys, and the two multiplied |
| `set_total_m`, `building_total_m` | the floors' totals added, per storey and with their storeys |
| `ask_over_pct` | the `--ask-over` share used |
| `unassigned` | `{code, floors: {floor, m, share_pct}[], labels}` for each colour or layer asked about; `share_pct` is of the floor's bill metres, `null` when the floor has none. A colour with labels along it that `bill` did not file by them adds `labels_along` (all of them, from every sheet), `labels_not_filed` (`none`, `two`, `one`, `few`, `run` or `cut`), `legend_rows` (the rows or codes named, or the rows sharing a word for `none`) and `labelled_pct` |
| `unassigned_labelled` | the same for such colours under the bar, when there are any |
| `unassigned_rest` | `{codes, m}` for the other colours under the bar, or `null` |
| `tag_series` | `{code, series, count, ids, sizes, floors}` for each series asked about |
| `tag_series_unchecked` | the codes of series found on sheets with no legend read |
| `storeys` | `{sheets, listed, unnamed, ranges}`: the sheets with a level list, how many storeys it names, the ids no floor covers and their ranges; `null` when no sheet has one |
| `sheets_added` | the titles `--sheet` added, in order |
| `filing_rules` | `{rules: {rule, value, default, changed}[], changed}`: the filing rules used (`label words`, `labelled share`, `label runs`) and those away from their defaults |
| `not_filed` | with `--labels`: `{floor, sheet, text, labels}` for each label kind no row files |
| `not_quantity` | `{text, reason}` for each kind `--not-quantity` marks |
| `risers_uncounted` | `{floor, labels}`: riser labels and tags no `--counts` save counts |
| `near_uncounted` | `{floor, text, near, labels}`: near spellings not counted |
| `per_head` | `{range_m, floors: {floor, heads, m, m_per_head, in_range}[]}` on floors with heads and pipe |
| `must_ask` | every code an `ask` row names: colours and layers, tag series, and each storey range |
| `lines` | the rows, `{kind, code, text}` |

A reader should refuse a `schema` it does not know.

### A takeoff, step by step

These are the outputs for the sample sheet the tests draw (`test/fixtures/sample.ts`).

```sh
drawing-axi info plan.pdf
```

```text
file: plan.pdf
page: 1 of 2
sheet: 494 x 317 mm
scale: "1:100, 27.78 pt per m (stated ratio, refined by the scale bar)"
layers: "8 with ink on this page, 9 in the file (1 switched off)"
geometry: "243 strokes, 2 fills, 0 images"
ink: "7 colours, 2 of them greys"
labels: "24 stroke-font, 1 font text, 1 notes"
size_labels: "9 (4 carry a slope or a system code, as a label on a pipe does)"
```

```sh
drawing-axi legend plan.pdf
```

```text
summary: 4 legend lines paired with the layer its sample is drawn on
box: "1050,93,1360,202"
legend[4]{text,layer,color,at}:
  צנרת ביוב,SEWER,"#ff00ff","1280,110"
  צנרת ניקוז מי גשם,RAIN,"#00bfff","1280,135"
  צנרת מים כבוי אש (F),FIRE,"#ff0000","1280,160"
  צנרת מים קרים,WATER,"#00ffff","1280,185"
```

The captions read sewer pipe, rainwater drain pipe, fire water pipe (F) and cold water pipe. The file stores them as `mbr, chuc` and the like: the keys a drafter typed in a Hebrew stroke font.

Over the whole sheet, `legend` also says whether what it found is a legend. A note's leader, a ceiling grid, airflow tags beside duct lines or the architect's furniture names can sit in a column as a legend's rows do. It scores the rows from 0 to 1: a row whose caption names a system scores 1 when its style is drawn on the plan outside the box, and 0.75 when it is not; a row in words it does not know scores 0.5 when its style is its own and drawn on the plan, and 0 otherwise. A row holding a tag, a flow (`1300 CFM`, `450 L/S`, `2000 m3/h`) or a duct size (`35X30`, `600x300`), names no system by a code, as a tag's code is the box it serves, and earns nothing for its style, unless a caption names a system by word; a pipe's single size (`Ø110`) is no tag. Under 0.5 the legend is not confirmed: the summary line says `legend not confirmed` with the score and the doubts, the answer adds `confirmed: no`, and `--save` writes `confirmed`, `confidence` and `doubts`. Look at its box with `render`; when it is the legend, pass that box to `summary --legend`. A legend read with `--region` is the caller's and is not scored. Before the score, rows that cannot be a legend's are passed over: a sample on a layer of a referenced file (a name with `|`), a sample line with other ink of its layer within 1 mm on paper of either end, a numbered note (`1.`, `B)`, `א.`), a caption of more than 12 words, and a line of a paragraph of notes (three or more lines one under the next, at most one with a sample beside it, more than three words a line). When no row passes them, the rows they passed over are a legend not confirmed, at 0, and the doubt says which tests they fail.

```sh
drawing-axi measure plan.pdf --group sewer=SEWER --group rain=RAIN --group fire=FIRE \
  --exclude 1050,93,1360,202 --save takeoff.json
```

```text
summary: "3 groups, 70 m in 6 runs"
scale: "1:100, 27.78 pt per m (stated ratio, refined by the scale bar)"
size_labels: "3 of 4 size labels in the area sit on a measured run; the others belong to pipe that is not in these groups, or fit no run"
groups[3]{group,length_m,runs,sized_m,unsized_m}:
  sewer,43,4,38,5
  rain,12,1,12,0
  fire,15,1,0,15
sizes[5]{group,size,length_m,labelled_m,runs}:
  sewer,Ø160,30,20,2
  sewer,Ø200,8,8,1
  sewer,unsized,5,null,1
  rain,Ø110,12,12,1
  fire,unsized,15,null,1
sized_by[3]{group,size,label,labelled_m,runs}:
  sewer,Ø160,Ø160-1%,20,1
  sewer,Ø200,Ø200-1%,8,1
  rain,Ø110,Ø110-2%,12,1
```

`box` is the legend's own area: the legend holds sample lines on the pipe layers, so a takeoff leaves it out. The fourth size label belongs to the water pipe, which this command did not measure. `sized_by` shows which label sized what, so a label of another system on a row is a wrong pairing to check. `--save` writes every run with its group, size, label and ends as JSON, to a thousandth of a metre, so a program can build the workbook without retyping numbers.

### What the numbers mean

- **Runs.** A pipe is plotted as dashes, and broken where a letter or a label sits on it. A run joins pieces that lie on one line and end near each other, and is measured end to end. A break with a linetype letter in it, such as the F of a fire line, is joined up to twice as wide. Some offices plot those letters as strokes on the pipe's layer; their bars join into a sparse line a point or two off the pipe, which is left out and counted in `settings`. A pipe drawn as two edges at most 8 points apart is measured once, as the centre line between them, and `settings` says `edge pairs: N joined`. A centre line with two side lines is left as drawn. A field of 8 or more short parallel runs side by side, under 15 points (5.3 mm) apart and within 3 degrees of one direction, is hatch, such as the strokes across a tank drawn in a pipe's colour: it is left out, `settings` counts it, `measure` names each colour's fields and where the first lies under `hatch`, and `summary` asks for a look with a `hatch` check. A run a size label sits on, a centre line of two edges and a band pipe are never hatch, and nor is a bundle of pipes that turn corners together. A wide line some programs plot as its hairline outline, a closed four-sided box at most 12 points (4.2 mm) wide and at least as long as it is wide, its two long sides parallel and its ends square across it or mitred where the line bends, often split by its diagonal into two triangles, is read as the one line along its middle (a box at most six times as long as it is wide, crossed by both diagonals or with a mark drawn inside it, is a symbol and stays as drawn): its sides are not two edges and its diagonal is no run of its own. `settings` counts such runs (`3 runs of wide lines plotted as outlines, read along their middle`), and they count as a pipe drawn as two edges in `edge_pairs` and in `summary`'s `two edges, one pipe` check, a legend sample plotted so among them. Offices set their own dash patterns, and one with breaks wider than the gap would be measured in pieces: when most of a style's breaks wider than the gap, at least eight, repeat one length within 15%, at least eight of those breaks end in the open, with no other piece of the style turning, branching or meeting a fitting there, and at least two lines repeat such a break three times or more (a fitting drawn once in each of a row of risers, or a riser diagram broken at each floor, is no pattern), and most dashes between those breaks repeat one length too (a wall broken at each column of a grid is no pattern), the style joins at its widest such break with 15% to spare, up to twice the gap, the break a linetype letter is bridged across (a pattern breaking wider is a row of furniture or fittings, and teaches nothing), read from the style's pieces on the whole sheet; `settings` names the group and the gap it learned (`group W joins pieces up to 12.6 mm apart, the break its own dash pattern repeats`). A learned gap only ever widens the default, since the default also bridges breaks at fittings and letters; `--gap` or `--group-gap` sets one and learns none. When a group's runs would grow by a fifth at a gap half as wide again, `gaps` says so; `--group-gap NAME=MM` sets a gap for that group alone. Curved pipe and runs shorter than 6 mm on paper are left out, except a stub of band pipe, such as the short length from a wall to a riser: `runs` and `measure` keep it when its width is a standard pipe size and it is at least 3 times as long as it is wide, and `settings` counts the stubs kept.
- **Scale.** The ratio comes from the title block. A scale bar can refine it by up to 2%. A larger difference needs confirmation from a separate dimension, including a bare number with oblique ticks or arrowheads: two decimal places are metres, and a whole number is tried as centimetres and as millimetres. A bar needs a number printed at each end, such as `0` and `5` or `0` and `16'`, or the ratio it is drawn at written at an end, such as `1 : 50` where the bar stops: the ruled rows of a table, a title block or a section alternate too, and carry neither. It also needs a printed `0` or a unit at one end, or cells with no plan line inside them, so a pipe bundle is not taken for one. A bar drawn as one box per cell is read as one bar. A bar of two or three cells needs both: a `0` at one end and a distance with a unit, such as `2 m`, at the other. A sheet whose caption gives its scale in feet and inches, such as `1/8" = 1'-0"`, is searched for a bar in feet first, of a round length such as 4, 8, 16 or 32 ft; `scale_bar` then reads like `16 ft in 4 cells`. A ratio written after a word for a slope, such as `FALL: 1:80`, `GRADIENT 1:40`, `SLOPE 1/100`, `שיפוע 1:50` or `@ 1:60`, is a fall, not a scale, and is not among the stated ratios. A sheet that holds no word as text, its words drawn as lines or set in a font that cannot be read, says `No readable scale text` rather than that it states no scale. `drawing-axi scale` shows the factor used, why it was chosen, and the bar's length in points, printed label when readable, and implied factor. Pass `--scale 1:N` or `--pt-per-m` when the sheet is wrong or silent.
- **Sizes.** A run takes the size of a label written along it: just beside the line, or in a break left in the line for it. A line that passes through the middle of a label's text is another pipe, and takes nothing. A run without a label takes the size of the runs of its own group that it touches, when they all agree. A band pipe takes neither from a size whose pipe is less than half as wide as the band, or more than about twice as wide (one half of a pipe drawn in two halves still fits): a main the branches tee into, or that a branch's label sits beside, stays `unsized`, and `band_widths` says how much. `labelled_m` is the part sized by a label of its own.
- **System codes.** A label such as `F-Ø4"` or `CW1-Ø3"` starts with its system's code. Name a group by that code (`--group F=<layer>`, `--group CW=<layer>`) and it takes only those labels and sizes written alone, never a slope label such as `Ø160-1%`, which is a gravity pipe's. No other group takes its labels. The code is the letters before the first digit, dots left out: `C.W.2` is `CW`, `OD7A` is `OD`. A label written in a break of a line still sizes that line, whatever its group is called. A coded label that sits on no run, as one on a leader does, is listed under `labels_apart`: the sheet names that size for the system, and does not say which pipe. It is a size to confirm, not a measured one.
- **Unsized.** What no label sizes is reported as `unsized`. The tool never guesses a size. `size_labels` says how many more labels a reach twice as wide would place, for an office that writes its sizes a few millimetres off the pipe. `--plain` adds sizes written alone, such as `Ø63`, that no riser tag claims. `summary` adds one by itself when it lies on exactly one run, with basis `plain`.
- **How sizes are written.** `1-1/4"` and `1¼"` read as `1 1/4"`; a feet-and-inches dimension such as `24'-0"`, or a width by a height such as `600mm W x 900mm H`, is never a size. `⌀`, `∅` and `ø` read as `Ø`, and `110mmØ`, `Ø110mm` and `110 mm` as `Ø110`. A code may follow the size (`4" CW`) when it ends the label or comes before a comma, bracket or slope; a word followed by more words (`Ø75 THROUGH WALL`) is a note, not a system; a status word before the size, such as `EX` in `EX-1" CW`, is not the system. The default words are `EX,EXIST,E,NEW,RELOC,R`; in `measure` a group named by one, such as `--group EX=<layer>`, makes it a system.
- **Sheets that repeat each other.** A building drawn at 1:50 on its own sheet repeats what the 1:100 general plan draws, often turned to suit the paper. `overlap <general.pdf> <detail.pdf>...` places each detail sheet on the general sheet from the lines they share: the scale from the two stated scales, then the turn from the directions lines run in, the shift from lines of the same length and direction, and all three refined by fitting each line to the nearest one. An enlarged plan cuts its grid lines and pipes at its own edge, so none of its lines may have a length the general sheet draws; when lengths give no placement that fits, the placement comes from where the detail's lines cross each other, laid on where the same lines cross on the general sheet. `fits` states the result: the scale found against the stated one, the turn, the shift, the share of the detail's lines within 0.5 mm of a general line, and their RMS distance. A sheet is placed when at least 20% of its lines lie that close, the scale found is within 10% of the stated one, and the box it covers on the general sheet is at least 1% of the detail sheet laid there; a sheet of another floor or place stays unplaced, and is left out of the net. A fit that fails the last two has collapsed, as one does when every line of the detail lies on one general line: `fits` says `not placed: the fit collapsed: check the sheet's direction and scale`. When the general sheet states no scale, as an `As indicated` general plan with only a graphic bar's caption does, and `--scale` is not given, `overlap` places the details first: each is tried at the standard ratios, and a placement whose lines lie within 0.5 mm gives the paper ratio r. The general scale is the detail's stated ratio over r, snapped to a standard ratio within 2%, and `general` says so, such as `1:100 from the fit of b.pdf (stated 1:50) at 0.5001`; `--save` gives it as `general.scale` with basis `fit` and that `text`. When two details' fits disagree by more than 2%, or none fits, it refuses with `scale_unknown` and says which. Then for each system, a band colour or a layer and colour matched on both sheets at any width, a detail run counts as shared where a run of the same system lies within `--near` (2 mm on the general sheet's paper) and within 6°. Each detail sheet nets against the general sheet and the detail sheets before it. `net_m` is the general sheet's length plus each detail's `only_m`: count the general sheet whole and add only what no earlier sheet draws. `other_m` is detail-only pipe that lies on another system of the general sheet, a colour to check. A mirrored sheet is not placed.
- **Riser tags.** A number in a circle is also how a plan marks rooms, grid lines and stairs, often with a pipe's size just below it. So `tags` pairs an id with a size only when both lie inside one tag frame (the smallest closed outline round the id, or box drawn as four separate lines, at most four times its text height and 15 mm across, on any layer), or when the id's own frame is drawn on a layer of the sheet's own office: not a referenced file's (a `|` in the name) and not an architect's (a name starting `A-` or `I-`, architecture and interiors in the National CAD Standard, ISO 13567 and AIA layer names). The head line `left_out` counts the stacked pairs this leaves out. `tags --loose` pairs any id and size stacked one line apart, framed or not, as before. `measure --plain` still holds back a size written beside any id, framed or not.
- **Not on a plan.** Vertical lengths, fittings, hangers and insulation are not drawn to scale on a plan. `tags` and `symbols` count what the sheet marks; the rest needs rules or a person.
- **Levels and depths.** A level tag (`T.L.` over `I.L.`) gives a pipe's levels at a point; `tags` and `symbols` report it as `level_tags` and never count it as a fixture, manhole or drain. A depth label (`H=55`) names the chamber or pit it points at; `symbols` counts those as `with_depth`.

### Floor areas

The output below is shortened.

```sh
drawing-axi area plan.pdf --out area.png --save area.json
```

```text
summary: "gross 520 m², net 498.2 m² after 2 voids; 1 recess left out"
outline: "chosen as the solid line style that closes the largest outline along drawn lines: the largest shape closed by (no layer)@#666666 w0.70 solid, measured to the middle of its outer lines; 6 openings up to 3 m closed, the widest 2.79 m at 530,150; 92% of its 120.4 m runs on a drawn line"
gross_m2: 520
net_m2: 498.2
stated_gross: "\"GROSS AREA 520.00 m2\" states 520 m²; the measured gross is 0% more"
rooms: "3 area labels inside the outline state 30 m², 6% of the gross area; 3 of 3 rooms found closed by the lines match their label within 3%, which confirms the scale"
voids[2]{kind,area_m2,basis,at,label}:
  courtyard,20,closed by the lines,"573,330",COURTYARD
  shaft,1.8,closed by the lines,"851,252",SHAFT
recesses[1]{area_m2,with_m2,at}:
  80.1,600.1,"575,604"
```

This is the made-up plan in `test/fixtures/area.ts`. `area` takes the walls from `--layer`, or tries the solid line styles with the most ink and lists them under `candidates`. A door or window is a gap in a wall: a straight line goes on past its end until it meets another line within `--opening` (3 m), and that closes the gap. A strip open at its ends, such as a neighbour's wall beside the building, stays open. The gross area is what the outside cannot reach, measured to the middle of the outer lines.

Walls drawn as filled bands are walls too. A grey band, or a coloured band too wide to be a pipe, is kept as the band itself; a coloured band of pipe width is the line already read along its middle. Either way a room is measured to the band's edges, the faces of the wall, not to the centre line, and `walls` states the thickness. A stroked line of the same layer and colour is read with the bands. A band counts as a wall when it is about 90 mm to 800 mm thick at the sheet's scale.

Some exports draw a wall as a knock-out: they fill the outer face of the wall grey or black, then fill the room inside it white, or another pale colour, so the wall is the ring left between the two fills. `area` reads such a wall when the outer shape is grey or black, the pale shape is drawn after it and lies inside it, and the wall across each of its sides, out to the outer shape's edge or to the next room, is about 90 mm to 800 mm thick. At least one of its rooms must be 2 m or more both ways and hold 4 m² or more: chambers, tanks, fittings and symbols are often drawn the same way, so a ring in a service's colour, a ring round a smaller space, and any ring on a sheet with no scale are not walls. The outer shape's edge is the outside face, so it gives `gross_m2`. Each pale shape is a room, measured inside the walls, and `centre_m2` to the middle of the ring. Several rooms knocked out of one shape are rooms with walls between them. A ring drawn as one filled path with a hole, by the even-odd rule or wound the other way by the non-zero rule, is the same wall. The shapes are read as drawn, so an L-shaped or turned room measures its own outline, not its box. A pale shape drawn before the outer one is covered by it, and one that only overlaps it is a tint: neither is a wall. The style is named like `(no layer)@#999999 knock-out` in `candidates`, `outline` and `--layer`, and `walls` says `knock-out walls`. `info` and `layers --by fill` count the fills read this way, `symbols` leaves them out, and `render` draws every fill in its own colour, in the order the sheet paints them.

- **Voids** are spaces the sheet marks: a label that says void, shaft, courtyard, atrium or light well (also חלל, פיר, חצר), a cross drawn corner to corner, or a point given with `--void`. Each is measured from the lines round it, or taken from the area its label states. Voids from `--min-void` (1 m²) up are taken off for `net_m2`.
- **Area labels** state square metres (`12.50 m²`, `12,5 m2`, `12 sqm`, `12 מ"ר`) or square feet, as offices that draw in feet write them (`135 SF`, `135 sq ft`, `135 sq. ft.`, `135 ft²`; `SF` in capitals only, and not before a dash and a number, so `SF-1` is a fan): a label in square feet is read as the square metres it states.
- **Recesses** are notches closed on three sides and open to the outside, such as the gap between two wings. They are not in the gross area. `with_m2` is the area with the notch closed across its mouth.
- **Attached spaces**, such as a stair or ramp drawn against the building with single lines, are left out. `left_out` says how much, and what the area is with them.
- **Room labels** that state an area are summed, and each is compared with the room it sits in. When rooms match their labels, the scale is confirmed. When they all measure one factor off, the warning names the scale that factor implies.
- **Named rooms** are listed under `spaces`, whether or not the sheet writes their area: each room a label sits in, named by its largest label, with `area_m2` inside its walls. When the walls are filled bands or knock-outs of one thickness, `centre_m2` is the room to the wall centre lines: its outline moved out by half a wall. Such walls close each room apart from the floor's outer face, so a room may be most of the floor.
- `--out` draws the outline in red over the chosen lines, voids in blue, recesses in orange and attached spaces in purple. Look at it before reporting a figure.

### Hebrew and PDF font text

CAD stroke fonts keep text in the file as the keys the drafter typed. drawing-axi turns `%%C` into Ø, reads Hebrew typed on Latin keys, puts digits stored back to front in reading order, and leaves Latin text alone. `labels --each --full` adds the stored text wherever decoding changed it.

Older Hebrew stroke fonts store DOS Hebrew bytes. drawing-axi reads all 27 letters, whether the file holds them as Windows-1252 characters, as C1 controls or as bytes. Some PDF writers leave a space for each letter their code page lacks, so a word loses letters with no other mark. A label from such a font is marked unreliable when a letter stands alone as a word, or when the sheet's labels together never use three of the eight commonest Hebrew letters in 40 or more letters stored directly (a letter coded `%%nnn` reaches the file whatever the writer, so it does not count); on such a sheet a label from that font is marked when its stored text holds a space: the writer leaves a space for each letter it loses, at the ends too, so a label stored with no space lost none and is read whole. A space between two words cannot be told from a lost letter, so such a label stays marked. `text_status` says stroke-font text lost letters. `legend`, `summary`, `symbols`, `tags` and `labels --count` name nothing from a marked label, and `legend`'s `unread` line gives the layer and place of each row whose caption is marked, to read on `render`. A legend in two languages writes each row twice, one line under the other: when the caption level with a sample is marked, the whole line the legend writes at one offset under (or over) every such caption names the row, and `legend` says so in `named_by_line`, with each row's layer and where the name was read. It takes that line only when every marked caption of the column has one on the same side at one offset, and more of the column's rows show a line there than on the other side (two at least, counting captions that read whole); otherwise the rows stay in `unread`. `legend --level-captions` turns it off.

When the PDF’s Unicode map is missing or maps a glyph to a control character, drawing-axi tries the font’s encoding. This includes numbered glyphs from legacy Hebrew fonts that store Windows-1255 bytes. If any font labels still cannot be decoded, `labels` leaves them out and reports `text_status` for the selected page, including in `--save` JSON. Ask for a PDF re-exported with selectable text.

Text runs on one baseline are joined when the gap is at most 0.3 em, and only then is right-to-left text put into reading order, so a caption split across runs stays one label. When a font’s Unicode map and its encoding name different Hebrew letters, the map is unreliable. `labels --each --full` shows `stored` as `unreliable` for those labels. `tags` and `legend` do not name a series from them, and `text_status` asks for a re-exported PDF.

## Exit codes and errors

`0` success, `1` an error, `2` a usage error. An error prints `message`, `code` and `usage` on stdout:

| Code | Meaning |
| --- | --- |
| `usage` | A bad flag or argument |
| `not_found`, `not_pdf` | No file there, or not a PDF |
| `encrypted`, `damaged`, `unsupported` | The PDF cannot be read as it is; the message names a `qpdf` command that fixes it |
| `too_large`, `timed_out` | More than the tool reads at once, or than the caller's deadline allows. `timed_out` means the shell call's `COMIS_DEADLINE` passed: run each sheet's command in its own call, in the foreground, since a command started in the background keeps the time of the call that started it |
| `no_page`, `unknown_layer` | The page or layer does not exist; the message lists what does |
| `scale_unknown` | The sheet states no scale; pass `--scale` |
| `exists` | `render --out` or `area --out` would replace a file; add `--force`. `edit --out` never replaces one |
| `invalid_ops` | The `edit` operations file is not valid; `field` names the wrong entry |
| `no_target`, `not_editable` | An `edit` operation finds nothing at its place, or names something it cannot change safely; `op` is its number |
| `verify_failed` | The edited file did not match what was asked when read again; nothing was written |
| `not_bill` | `bill --check`: the workbook does not hold the cells `bill` or `summary --xlsx` wrote; `differs` says what differs |

## Safety

- It reads the file you name and writes only the files you name with `--out`, `--save`, `--xlsx` and `--kinds-out`, and its cache. `edit` writes its new file under a private name beside `--out` and links it into place only after checking it. It opens no network connection.
- **Cache.** A large sheet takes seconds and hundreds of megabytes to read, and a takeoff runs many commands on it. So the first command on a page keeps what it read in `~/.cache/drawing-axi` (or `$XDG_CACHE_HOME/drawing-axi`), and the next commands on the same file read that instead of the PDF. An entry is named by a hash of the file's bytes, the page and the tool's version: a changed file is read again. The folder and its entries are private to the user (modes 0700 and 0600), a folder others can write to is not used, a damaged entry is read as missing, and the least recently used entries are dropped past 1 GB. Set `DRAWING_AXI_CACHE` to another folder's full path, or to `off`.
- A drawing is untrusted input. File size, decoded size, nesting and geometry are bounded, and a damaged file fails with an error.
- Text from the file is data. Invisible and bidirectional-control characters are shown as escapes, so a label cannot hide or reorder output.

## Development

```sh
git clone https://github.com/comisai/drawing-axi.git
cd drawing-axi
npm ci
npm run check       # type-check, lint, unit, contract and AXI-principle tests
npm run build       # dist/bin/drawing-axi.js
npm run test:dist   # contract and AXI-principle tests against the built CLI
```

Tests draw their own sample sheet (`test/fixtures/`). No real drawing is in this repository. See [CONTRIBUTING](CONTRIBUTING.md) for the rules and the live test, and [docs/](docs/) for the design, the implementation plan and the master plan.

## License

[MIT](LICENSE). See [NOTICE](NOTICE).
