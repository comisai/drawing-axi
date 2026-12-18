# Recipes

Tested combinations for common questions. Positions are points from the top-left corner of the sheet. Every command here is exercised by `test/contract/recipes.test.ts` against the sample sheet.

## Is this drawing readable at all?

```sh
drawing-axi info plan.pdf
drawing-axi info plan.pdf --page 2
```

A PDF page is one sheet; every command takes `--page`. Read `layers`, `labels` and `scale`. `notes` appears only when something is missing. A scan says "This page is a picture". A print whose drawing is picture tiles says "Pictures cover 100% of this page: the drawing is a picture"; ask for the CAD plot, since the lines it does hold are only what was drawn over the pictures. To read such a sheet meanwhile, such as a schematic of risers and meters, run `render` on the whole page: it draws the pictures, and when they hold more detail than the page's picture shows, `tiles` lists the regions to render again with the `--zoom` it names. Read sizes and values off those crops; measure nothing on them. `ink` says which colours the lines are drawn in. A sheet with no layers says to split by colour, or, when its ink is all greys, by line width and dash. Do not measure a sheet whose scale is "not stated" without `--scale`.

## The whole sheet in one call

```sh
drawing-axi summary plan.pdf --out summary.png --save summary.json
drawing-axi summary plan.pdf --xlsx takeoff.xlsx   # the same tables as a workbook, every row
```

`summary` reads the scale, the legend, the layers, each legend system's length, the symbol kinds and the named rooms in one call, and checks them: a scale bar against the stated ratio, colours with runs that the legend leaves out, band colours not in the legend, a legend symbol whose shape differs from the plan's, and written room areas against the measured rooms. Its `systems`, `sizes`, `runs` and totals count only what the legend names. Every other colour is under `unassigned` with `legend: false`, and `totals` gives both sums: it may be walls, furniture or other background, or a pipe the legend leaves out, so never add it to a total or call it a system on its length alone. A grey or black layer of the sheet's own is listed there by name (`layer`) when it is drawn mostly in a legend system's width; one drawn otherwise that the owner or its labels call a pipe is listed with `--list-layer <layer>`. When the note says `bill files #rrggbb as W1 by N of M labels`, `bill` will file that colour so; give `--assign` only to file it otherwise. Its `labels_name`, such as `SAN, 2 of 2 labels`, is what its own labels name, as `layers --by fill` gives it: evidence to weigh across the set, not a system. Report the unassigned length beside the total, with its share. When its labels, `layers --by fill`, `legend_colour_of` or the owner show that a colour is a pipe, measure it with `--group`, at most 60 at a time, and report it as that system, saying that the legend does not name it. A `no legend system measured` headline means no length is legend evidence, not that the sheet holds no pipe. When the legend is on another sheet of the set, such as a symbols sheet, run `summary <plan.pdf> --legend-from <legend.pdf>:<page>`: its rows name plan layers by layer name or colour and dash, and the `named systems` check lists every row that matched no plan line, with the reason. When there is no legend anywhere and the owner or the drawing's own labels say which layer carries which system, name each with `--system '<name>=<layer>'`, in `--group`'s grammar, and say so in the report: those rows read `basis: flag`. A `--system` on a colour the legend does not list, labelled on one run only, reads `asked`: `bill` asks the owner about it and keeps it out of the totals, so ask, and give `bill --confirm '<name>'` only after the owner says it is that pipe; `bill --assign` of its colour is refused until then. Never name a system from a layer name alone. On a sheet with more than 60 colours that carry runs, the `colours measured` check names the ones not measured. When every check passes, report from it. When one does not, run the command its `help` names; the other figures stand. Read the picture once, in the next turn. A picture page gives only its check; read it with `render` as below. A sheet drawn only with filled shapes gives the walls read from them (`knockout_walls`, `wall_bands`) and the floor and rooms `area` measures with those walls, and no lengths. Read `area` there: when it names other closed shapes, run `area --region` round each. When the owner wants a workbook, add `--xlsx <file.xlsx>` instead of writing a script: it holds the systems, the rooms with a count column per symbol kind, the symbols and the checks, with every row. Hand it in as it is, or add columns to it.

## Repeat a takeoff after one change

```sh
drawing-axi summary plan.pdf --system A=SEWER --remember --save first.json
drawing-axi summary plan.pdf --again first.json --system B=RAIN --save second.json
drawing-axi labels plan.pdf --save labels.json
drawing-axi bill F1=second.json --labels labels.json --preflight --full --save first-bill.json --xlsx first.xlsx
drawing-axi bill F1=second.json --labels labels.json --again first-bill.json --not-quantity '1 : 100=Scale' --xlsx revised.xlsx
```

Use the actual layer names on the sheet. The second summary keeps system A and adds B. The first bill lists all unfiled kinds and checks for omitted rooms and zero placements. To give several decisions together, put each `text=reason` on its own line in a UTF-8 file and use `--not-quantity-file notes.txt`. The tool checks each against the saved labels. Supply the file inputs and outputs again on every run.

## Which layer is which system?

Read the visible revision first. If a previous revision is relevant, add `--include-off` to `layers`, `runs` or `measure` to include its switched-off layers.

```sh
drawing-axi legend plan.pdf
drawing-axi layers plan.pdf --limit 30
drawing-axi layers plan.pdf --split --match WATER
```

The legend gives the drawing's own words. `layers` shows what the legend leaves out. `--split` shows when one layer holds two colours; then name the colour: `WATER@#0000ff`. `--own` leaves out the layers of referenced files, which are mostly the architect's background: `drawing-axi layers plan.pdf --own --split --save layers.json` is every layer of the drawing itself, by colour, as a file.

On a sheet that keeps no layers, only a colour names a system: a grey or black line beside a caption is no legend sample there, and a column of rows among the plan's walls and pipes, such as room names or pipe tags beside short plan lines, is passed over unless at least half its captions name what a system carries. A legend whose samples are small pictures of a pipe is read as swatches, each in the sheet's ink nearest the picture's colour.

When `legend` says `legend not confirmed`, its rows may be notes, tags, furniture or plan lines, and `summary` measures no system from them: they are under `legend_candidates`, their colours under `unassigned`. Look at the box with `render --region`. If it is the legend, run `summary --legend <x0,y0,x1,y1>` with the box round every row of it (`summary` lists cut rows under `legend rows left out`, and `bill` refuses the save); if it is not, find the legend as below. Never file the candidates' colours as systems on their own.

If `legend` finds nothing, find the legend's place and draw a box round it:

```sh
drawing-axi labels plan.pdf --match 'legend|מקרא' --each
drawing-axi legend plan.pdf --region 1040,70,1400,200
drawing-axi summary plan.pdf --legend 1040,70,1400,200
```

## How much pipe, by size?

```sh
drawing-axi legend plan.pdf            # its box is what to leave out
drawing-axi measure plan.pdf \
  --group sewer=SEWER --group rain=RAIN --group fire=FIRE --group water=WATER@#0000ff \
  --exclude 1050,93,1360,202 --save takeoff.json
```

- Put every system in one command, so a label goes to its own pipe and not to a neighbour's.
- Exclude the legend, and a title block or detail that holds lines on the pipe layers. `legend` prints its own `box`; read other boxes off a picture with `render --grid`.
- Check `repeated_views` for a run shown twice at the same scale, such as R-17 between A1 and B2.
  Compare the saved `places` with `render --labels --grid` before excluding a copy.
  Use `--repeat-reach` to change the 5 mm label search and `--repeat-tolerance` for span differences over 0.5 mm on paper.
  All drawings count until you exclude one.
- `summary` names pipe measured outside the main view, in the title strip or the margin, with its box: `A key plan or title area? Exclude it with --exclude <box>, or confirm it is drawing with --main-view <box>`, the view widened to take it in. Look at the box on `--out` and do one or the other before `bill`; `bill` repeats the line until then.
- Use `--exclude` for a legend, key plan, title area or part of the floor billed separately. Splitting off part of a floor takes boxes at least 50 mm across both ways (`--part-mm`). Give `--main-view` when the summary reads no main view. `--empties` cannot remove all of a legend system's measured length. `--legend-style-m` can tighten the 0.5 m protection for runs in their legend style. Coverage and `bill --check` show an explicit setting. For every boxed-out unassigned colour or run with a size label, read its metres in Unassigned and ask the owner about it.
- Check the fraction of the drawn plan removed by small boxes with `--cut-share`.
  A box around one of two 4.5 m copies removes 25% of an 18 m plan, even if those copies make up a whole system.
  The default limit is 50%, and the separate whole-system checks still apply.
- `size_labels` says how many size labels found a run. Labels that found none belong to pipe you did not measure, or sit too far from any run.
- When labels carry a system code (`F-Ø4"`, `CW1-Ø3"`: see `drawing-axi labels plan.pdf --sizes`), name each group by its code: `--group F=FIRE --group CW=WATER`. A coded label beside a line then sizes only the group of that code. A label written in a break of a line sizes that line whatever its group is called.
- `sized_by` shows which label sized what. Check it: a label of another system there is a wrong pairing.
- `labels_apart` lists coded labels that sit on no run. The sheet names that size for the system without saying which pipe: report it as the sheet's stated size, to confirm, and leave the rows unsized.
- A layer whose name holds a `+` works as it is written: `--group x=A+B`.
- `gaps` names a group whose dashes are farther apart than `--gap`; check with `runs`, then pass `--group-gap NAME=MM` for that group only. Lowering `--gap` for the whole sheet breaks other lines.
- Where the legend's layer is drawn in more than one colour, the legend hint names the sample colour (`LAYER@#rrggbb`). Pass that. If the group is the whole layer, `colours` lists the metres of each colour and the one the legend names.
- A pipe drawn as two edges is one run, measured on its centre line and on through each corner and tee to the centre line of the run it meets. `settings` says `edge pairs: N joined` when that happened. `summary` says so as a `two edges, one pipe` check: a `pass` where the legend sample is drawn as two edges too, so the length needs no halving, and also where the edges carry one size label between them, several along them, or none: that is one pipe. Only edges that each carry a size label of their own, one on each side, may be two pipes side by side, and are a `look`: render that run before adding a second pipe. `bill` refuses a `--rows` length that repeats a centre-line run (`--not-repeat <row>` takes one that is another pipe). A pipe drawn with a centre line and two side lines is unchanged.
- Hatch in a pipe's colour, such as the strokes across a water tank, is no pipe. A field of 8 or more short parallel runs side by side, under 5.3 mm apart on paper and within 3 degrees of one direction, is left out of every length. `settings` counts the fields and their metres, `measure` adds a `hatch` line (and `hatch_fields` in `--save`) naming each colour's fields and where the first lies, and `summary` adds a `hatch` check, `look`, for a legend system's colour. Render the place it names before trusting the total. Two pipes side by side are 2 runs, not 8, and stay; so do pieces of one line drawn over each other, and a bundle of pipes that turn corners together; a run a size label sits on, a centre line of two edges, and a band pipe are never hatch.
- Compare the learned `settings.reach_mm` with `off_mm` in `sized_by`. A slope or code label may teach a wider gap if at least three labels agree within half a text height and each sits within three text heights. Adjust `--reach-labels 3` and `--reach-max 3` for a different convention. Compare with `--reach-learn off` or set a fixed `--reach` on either command. A fixed value on `summary` also changes the tag and frame reach.
- Read `size_labels` for the distance to any remaining clear matches. Inspect both runs of a contested `unplaced` label. Past 1.5 mm, the nearer run must be at most half as far as the other by default (`--size-margin 0.5`). Widening the reach keeps that check.
- If `labels --sizes` shows many sizes with no code and no slope, and the sheet writes sizes beside its pipes, `--plain` uses those that no riser tag claims. Check `sized_by`. `summary` already uses such a size where it lies on exactly one run (basis `plain`).
- For ductwork, name the system a duct: `--group 'Supply duct=M-SUPPLY'`, or `--system 'Supply duct=<selector>'` on `summary`. Only then does a width by a height such as `500x250` size a run, and `bill` writes the metres of each size on its first sheet. `labels --sizes` lists the sizes a sheet writes so (`duct_sizes`). A branch with no size of its own stays `unsized`; it never takes the main's. Where a straight duct changes size, look at `size_conflicts`: the place is not drawn, so the sheet does not say how many metres each size has.
- The saved file lists every label that found no run (`unplaced`) with its place, and the layers of each group.
- Run `drawing-axi help measure` for the saved JSON fields and types, or `drawing-axi help --all` for the full command reference.
- Check `labels --sizes` for the written slope, including `i=2%`. On a broken bend compare `labelled_m` with `along_m`. The saved `along` runs carry the original label. Use `measure --why-unsized` to find where the carry stops. Check the indicated gap against the plot before changing `--group-gap`, `--bend-angle` (30 degrees) or `--chamber-width` (4 pipe widths).
- Look up each `size_conflicts` place on the drawing. Compare `given` with `own` and the original `labels`. A size written alone needs a best score at most half the next score to override a connection (`--size-margin 0.5`). A conflicting size in a sentence can also leave a run open when the text fits it best. Keep the size out of the bill until settled. Check the local nominal sizes before adding repeatable pairs such as `--size-same 'Ø125=DN125'`.
- Check `size_proposals` for a leg through two chambers. Inspect the labels at both ends and the length. The default `--carry-chambers off` leaves it unsized. To apply agreeing pairs, rerun `drawing-axi summary plan.pdf --carry-chambers agree --save checked.json` and use that save in `bill`. A single sized end can never settle the leg.
- `unsized` rows have no settled size. Size them from riser tags or the legend, with the owner. Never guess.

## Where is that run?

```sh
drawing-axi runs plan.pdf --layer SEWER --limit 5
drawing-axi render plan.pdf --layer SEWER --region 50,150,700,650 --labels --grid --out crop.png
```

Then look at `crop.png`. Its long side is at most 1568 pixels. The grid's numbers are the same coordinates the commands print.

## How many risers of each size?

```sh
drawing-axi tags plan.pdf --exclude 1000,0,1400,900
drawing-axi tags plan.pdf --each --match '^O|Ø'
```

A tag can pair an identifier with a size. Each row is a series, a size and the tag's frame, the closed outline round it, as plain geometry: `circle`, `4 corners`, `4 corners, turned 45°`, `6 corners`, `other outline` or `none`. Its `legend` is the caption beside the legend's sample of the same frame. Shapes mean what each office's legend says they mean, so read the type from `legend`, never from the shape's name; when `no_legend` names a frame, read the legend or the notes (`drawing-axi labels plan.pdf --match <word>`) or ask. A riser written as one label, such as `P-7 Ø4" UP/DN`, is a row with `frame` `riser label`; give an office's own direction words with `--risers 'RISE|DROP'`. Use `--save` on each sheet. A numbered point repeated on the ceiling sheet counts once on that floor even without a fitted overlap. Use `bill --tag-identity place` when the sheets number separate sets independently.

For a series without sizes, look for three distinct numbers in frames, near symbols or at leader ends. For shorter series use `--id-series-min 2` or `tags --match V`. Read the `numbers` column. A joined label counts as one point unless you give `bill --count-ids numbers`. Render the area around a gap in the sequence. Count only the tags actually found.

Keep a frame legend in the `tags --key` box, including both edges of each caption. For lengths, pass a separate `--exclude` around non-plan panels. The symbol key alone does not exclude linework from a summary. Keep line swatches in a tight `--legend` box. Where `ambiguous_legend` appears, list the series and count and check the legend before naming the service. Rebuild the tag save and summary together when a sheet changes.

For revisions, get `source_sha256` from `info --full`, use the bound [edit format](../README.md#editing-a-drawing) and compare crops after the second read. A stroke-font change needs a named example already drawn at the same scale. If the strokes share space with other marks, ask for the native drawing.

Price the tags per floor and storey with the summaries, never in a script: `bill <floor>=<summary.json>... --counts <floor>=<tags.json> --xlsx bill.xlsx`. Each series, size and frame is a row on its floor, and a range floor such as `3-7` counts each once per storey on the `Summary` sheet.

### The defaults, and why

These rules hold on any CAD plot; the numbers are defaults, chosen on real sheets of one office, with a flag where another office may well differ.

| Rule | Default | Why | Change it |
| --- | --- | --- | --- |
| A tag frame holds its identifier's whole box | at most four text heights and 15 mm across | a frame is drawn round its text; a room or a fitting box is larger | none: the rule `labels --count` sizes a label by |
| A letter alone or a number with a sub-number is an identifier only in a frame shared with its size | always | bare, such text is a grid line, a view or a note as often as a tag | none: a bare one is not counted |
| A frame's geometry | circle when 12 or more points lie within 8% of one radius; corners where the outline turns 30° or more; `turned` when no side is within 10° of the sheet's axes, to 5° | geometry, not meaning: a square on its corner and one square to the sheet are drawn apart on purpose | none |
| A legend sample | an empty outline of the same geometry, from half to three times the frame's size, a caption on its row within eight sample widths, in a column of two or more samples | a legend draws its samples one under another, captions on one side; a lone outline beside a word on the plan is no legend | read the legend with `labels --match` |
| Riser words | `UP`, `DN`, `DOWN`, alone or as `UP/DN`, outside the size (`DN 50` is a size); a label with two size pieces is set aside in `risers_unclear` | the words most plots write; right-to-left text can split a size, and a split size is never guessed | `--risers 'RISE|DROP'`, or `--risers none` |
| `labels --count` leaves the legend box out | the box `legend` finds, 10 points round it, when confirmed; a caption counts | a sample beside its caption is no fixture | `--keep-legend` |
| A `--count` variant after `\|` is another spelling of its text | it equals the text with case, spaces and marks left out, or shares a word with it (a piece between spaces or slashes holding a letter and two characters or more; one letter off from four letters); one that shares none and is written on the sheet is refused | `\|` merges counts, and a different label joined by mistake doubles a row unseen | `--same-item` confirms an abbreviation or a name in another language |

## Does this label name one system?

Run `labels plan.pdf --match DR --save matches.json` and inspect `ambiguous` before assigning a system.
Check the drawing for a question mark or alternatives such as `DR/SW`.
Use `--exact` to search the original text and confirm the system before filing it.

## How many of this fixture, per floor?

```sh
drawing-axi labels plan.pdf --count R1 --count 'R2|R-2' --count FD --save counts.json
```

When the plan marks fixtures, boxes or riser tags by a written text, count the text, not the symbols, and never in a script. `--count` takes the label's whole text, with other spellings after `|`; case, quote marks and final letter forms do not matter (`--exact` makes them), digits and other letters do; a code of single letters such as `C` or `c1` keeps its case. Labels drawn twice at one place count once, and a tag's size comes from the frame round it. Labels in the legend box are left out by themselves (`legend_box` says how many; `--keep-legend` counts them). With `--region`, `outside_region` says how many more of each text lie outside it: count the whole sheet and leave a box out with `--exclude` rather than pick a region by hand. `near` lists labels that differ from a text only by digits or by one letter, such as `Station3''` beside `Station 3`: they are not counted. When one names the same item, add it as a variant; when unsure, ask. `by_variant` gives each variant its own count. A variant that shares no word with the first text, such as `TG4` beside `Floor Gully DN 50`, and is written on the sheet is refused with both counts, since it is often another item: count it with its own `--count`, or, when it is the same item written another way, such as an abbreviation or its name in another language, pass `--same-item`. A text with 0 is in `not_found`: find how the sheet writes it with `labels --match`, whose `near` lists such spellings too, and add that spelling as a variant. Then price the counts per floor with the summaries: `bill <floor>=<summary.json>... --counts <floor>=<counts.json> --xlsx bill.xlsx`, one `--counts` per sheet. `bill` leaves out the labels in the summary's legend box and `--exclude` boxes, nets two sheets of a floor through their `--overlap`, and counts a typical floor's storeys on its `Summary` sheet.

## How far apart are two centres?

Save the marks with `symbols plan.pdf --layer MARKS --save marks.json` and the runs with `runs plan.pdf --layer ROUTES --save runs.json`.
Use the fractional points in `places` or the saved run's `from` and `to`.
For combined kinds, run `symbols plan.pdf --by style --save kinds.json` and read `combined[].places`.
On a sheet with several scales, first select one view with `--region` on both commands and set its `--scale`.
Divide the distance in points by `scale.pt_per_m` from the runs file.
Rounding each end to a whole point can turn 10.40 m into 10.407 m at 1:100.

## How many of this symbol?

```sh
drawing-axi summary plan.pdf --save floor.json
drawing-axi symbols plan.pdf --layer SYMBOLS --for-bill --save items.json
drawing-axi bill F1=floor.json --counts F1=items.json --xlsx counted.xlsx
```

When a key names the symbols, add `--key 40,40,320,200` to both commands with the box around your key. Review the sample captions and placed counts before using them. Without a key use `--layer` to limit the kinds you want to price. The bill matches the sealed counts to the summary by file and page.

```sh
drawing-axi symbols plan.pdf --layer SYMBOLS
drawing-axi symbols plan.pdf --by style
drawing-axi symbols plan.pdf --by style --region 380,300,600,400
drawing-axi render plan.pdf --layer SYMBOLS --region 380,300,600,400 --out symbols.png
```

`symbols` counts groups of the same shape, size and make-up, each layer on its own. A circle, a circle with a cross and a hatched circle of one size are different kinds, and so are a square and a filled square. It does not know what they mean: render one `first_at` and look. `--save` writes the place and shape of every symbol.

The shape names an outline and what is drawn in it or round it: `circle`, `square`, `rectangle`, `triangle`, `pentagon`, `hexagon` or `octagon`; `filled`, `hatched`, `with cross`, `with dot` or `with line`; a `star` (a line with points, or three lines or more through the middle); and `with rays` for a ring or a disc with three arms or more out from it, as sprinkler heads are drawn. An upright head is often a `circle with rays` and a pendent head a `filled circle with rays`, so the heads are a kind of their own even when the legend is empty. Rays drawn apart from their ring, such as small triangles round it, still count as its rays. A disc in the middle of a ring is that ring's, not a symbol of its own.

A pipe drawn as a filled band is left out, and so are the fills it was read from: pipe of the heads' own colour never joins them into one group, and never counts as a symbol.

### Count and measure framed pieces

Point `summary --key` or `--legend` at the sample and caption. A matching style, width and inner pattern identify the kind. A code beside one piece or at its leader can also link the kind to a catalogue row. Confirm that the measured `width_m` and the written `section` make sense together. A written section never sets the measured width.

For black, grey or pale pieces, check the layer. A matching sample or a code on one piece can name the kind on that layer. A plan without layers needs a code or leader at each piece. Conflicting codes leave the kind open.

Look at `framed_skipped` before billing. The check counts all skipped kinds and pieces. By default the list shows five kinds, with `framed_skipped_more` for the rest. Increase `--frames-listed` to see more or set it to 0 to keep just the counts. Render a box around `first_at`. Only name a selector after checking what else it covers.

```sh
drawing-axi summary plan.pdf --frames-listed 10 --save review.json
drawing-axi render plan.pdf --region 110,240,320,350 --out piece.png
drawing-axi summary plan.pdf --item 'PARTS@#000000=Assembly A' --item-nested inner --save floor.json
drawing-axi bill F1=floor.json --xlsx pieces.xlsx
```

For a double outline, compare `length_m` with `inner_length_m`. The example bills the inner length. The default `outer` bills the outside length once. Use `separate` only when the two outlines represent separate pieces. Repeat the frame options on `overlap` when comparing plans. Use the key and legend boxes there only when they fit both sheets.

For each `framed_unnamed` kind, render its `first_at` point. After the owner names it, rerun with `--item '(no layer)@#0040d9=Assembly A'`. The bill prices the count and length on separate rows and keeps both out of pipe lengths. Compare with `--no-items` to inspect the original runs.

### Level tags, chambers and pits

```sh
drawing-axi symbols plan.pdf --by style
drawing-axi tags plan.pdf
```

A level tag, `T.L. = -5.82` over `I.L. = -5.98`, gives the top and invert levels of a pipe at a point. It is no fixture, manhole or drain. `level_tags` says how many the sheet holds, and a box or mask drawn round one is left out of the counts. `--save` lists them under `level_tags`.

A depth label, `H=55`, names a chamber or a pit: the outline a leader line from the label ends on, the outline it is written in, or else the nearest outline at least as tall as its text within `--depth-reach` (5 mm on paper). A larger outline round the label is a room, and is never named. `with_depth` counts the symbols of each kind that a depth label names, `chambers` lists the kinds most named, and `--save` gives each named symbol its `depth`. Count chambers from their outlines with a depth beside them, never from labels alone.

Symbols drawn in the same style as the pipe they sit on, such as sprinkler heads on a pipe's outline, touch that line and through it each other. A group over `--max-symbol` (20 mm on paper) is split: the straight pieces that make up lines longer than twice `--join` are left out, the rest is grouped again with pieces that nearly touch, and what is left of the line itself is dropped. A symbol inside a split loses any straight line of its own longer than that, such as a long cross. Lower `--max-symbol` to split smaller clusters. A filled disc, such as a riser drawn in its system's colour at the end of a pipe, is a symbol of its own: it takes only what lies on it, never the fill of the bend beside it, and a disc drawn twice in one place is one part. A symbol with a tag, a leader or a fitting set against it, such as a head beside a coupling on its pipe, is a group of its kind's shape, as wide and somewhat longer. A few such groups (at most a fifth of the kind's count, for each size), as wide and up to `--attached` (2) times as long, are counted in the kind, and `attached` says how many of its count they are. A few of the shape in the same size with a stray piece more are counted in too. A few smaller ones, often a head partly hidden under another line, and a few longer or larger ones are not counted in. `candidates` lists both, each with the kind it is an odd size of (`of`), whether it is counted (`counted`) and a `first_at` to render. Render one of each before delivering, and add a smaller or larger one only when it is the same symbol. `--attached 1` keeps every other size apart. A fill-only symbol drawn at an angle, such as a pit turned with the wall it stands by, keeps its own size, so it counts with the pits square to the sheet. A symbol's size is the smallest box round it at any turn, so a head turned a few degrees is the same kind, and kinds of one shape and size whose parts differ by at most 5% are counted as one.

`--by style` lists every line style in one call, and each row's `layer` is the selector `--layer` takes, such as `RISERS@#111111 w0.70 solid`. Use it when the symbols you want are not on the layer you already named: columns, risers and chutes are often different styles. `--region` counts only the symbols in that box. Pass a row's `layer` back to `symbols` or `render` to look at one style; quote it, since it holds spaces.

A symbol drawn in several styles of one layer, such as a sprinkler head drawn as a ring in one style round a disc in another, or rays in one style round a disc, is a part in each style's row. `combined` lists each such symbol once, by what it is made of: `shape` names its parts, largest first (`circle + filled circle`), `size` is the largest part's, and `layer` names each part's style. A part is drawn in another when its centre lies within 0.6 of the larger part's half-width, in another style of the same layer. Each style gives a symbol one part at most, and a symbol needs two different shapes, so linework drawn twice in two near greys is not one. A kind drawn only once on one layer is left to the style rows. At the same centre across layers, a mark counts as one symbol with overlays. Separate samples in the key can establish two kinds. The overlays column lists the number of absorbed marks and their layers. In `--save`, it gives an object with `count` and `layers`. Count such heads from `combined`, not from their parts' rows: the style rows, and the headline count, still count each part. The answer shows up to the 8 most frequent, all under `--full`, and `--save` writes all, each with its `parts` and `places`. `combined` takes only the room the style rows leave: where none of it fits the answer, `combined_note` says `combined left out to fit; --save writes it` (under `--full`, `past the --full limit`), and an answer with no room even for that line has neither. Read it from the `--save` file then.

`near_labels` gives each kind the labels written beside its symbols, as remarks with their counts. Use the key’s symbol and type to name the kind. Split a kind only when the key or notes give the label as a type of its own. Each label of up to 24 characters goes to the one symbol nearest it, measured from the label's box to the symbol's centre, within 10 mm on paper. A symbol under `combined` takes its parts' labels, so its remarks appear on the `combined` row. A line or a kind under 1.5 mm on paper, such as a head's rays drawn in a style of their own, takes none. On a sheet of CAD stroke-font text, font text is the background plan and is passed over, as `render` does; level tags and depth labels have their own lines (`level_tags`, `with_depth`). A row reads `K=8.0 ×12; K=5.6 ×3 (on 15 of 16)`: each text with how many times it was written beside the kind, the three most written (`; 2 more` past them), and how many of the kind's symbols have one. A part's row keeps its own count, so a disc row may say `(on 4 of 40)` where most of its discs are heads under `combined`. Like `combined`, they take only the room the style rows leave: where they do not fit, `near_labels` says `near_labels left out to fit; --save writes it`, and the `--save` file has them on every row.

### Name every kind from one picture

```sh
drawing-axi symbols plan.pdf --by style --save plan-symbols.json --kinds-out plan-kinds.png --key 40,40,200,160
```

`--kinds-out` writes one PNG to name the kinds from, instead of a crop of each kind and each key sample in turn. At the top is the box `--key` names, the sheet's symbol key, drawn with its captions; give it when the key is a table apart from the legend, such as a sprinkler head key. Under it are up to 12 tiles, one place of each kind: the first 6 `combined` rows, tagged `C1`, `C2`…, then the larger `symbols` rows, tagged `S1`, `S2`… by their place in the list, skipping lines and kinds under 1.5 mm on paper. Each tile shows three times the kind's size round its place, with every layer, and orange corners round the kind. Its caption gives the tag, the count, the shape, the size and the style. With `--key`, a tile shows a place outside the key, since a key's sample may be drawn unlike the plan's. `kinds_sheet` in the answer names the file and says what it holds. `--key` without `--kinds-out` writes nothing and gives `key_placed`: each sample in the key, by its caption (on either side of it), with how many of its shape and size the area outside the key places, matched by line style or else by layer and colour, and 0 as `searched in the drawing area`; `--save` keeps them as `key`. The counts above still take the key's samples in. `summary` gives the same line for the legend and a key it finds, as `legend_placed`. Read it once, name each kind from the key, and crop only a kind it leaves unclear. `--kinds-out` replaces a file already there, as `--save` does. With no kind large enough and no `--key`, nothing is written, and `kinds_sheet` says so.

## How large is the floor?

```sh
drawing-axi area plan.pdf --out area.png --save area.json
drawing-axi layers plan.pdf --page 2 --split --by style
drawing-axi area plan.pdf --page 2 --layer '(no layer)@#000000 w1.00 solid' --out area.svg
drawing-axi area plan.pdf --layer TITLE --region 1050,210,1400,330 --void 1200,280 --opening 2
```

`area` gives the gross floor area that the walls close, measured to the middle of their outer lines. It also gives the net area with the voids taken off. Never refuse an area: run `area`, look at its picture, and report what it says it left out.

- **The walls.** Without `--layer`, it tries the solid line styles with the most ink, the filled wall bands and the knock-out walls. It takes the one that closes the largest outline along drawn lines, not across gaps, and lists the others under `candidates`. A closed frame as large as the sheet is never a floor. Pass `--layer` to name the walls yourself, as `layers --split --by style` prints them, or pass a candidate ending in `wall` for a filled band. Name several with `+` or repeat the flag when the outer walls, columns or glazing are drawn in different styles. A filled band about 90 mm to 800 mm thick is a wall: a room is measured to the band's edges, and `walls` states the thickness. A stroked line of the same layer and colour is read with it.
- **Knock-out walls.** Some exports fill the wall's outer face grey and the room inside it white over it, so no line is drawn and `render` shows the wall as a grey ring. `area` reads such a ring as walls, and names the style with `knock-out`, such as `(no layer)@#999999 knock-out`: pass it with `--layer`, or leave it out by naming the others. The grey shape's edge gives `gross_m2`; each white shape inside it is a room under `spaces`. Only a grey or black ring with at least one room 2 m or more both ways, on a sheet with a scale (or one given with `--scale`), is a wall: coloured rings and small ones are chambers and symbols. `info` and `layers --by fill` say how many fills were read this way.
- **Openings.** A door or window is a gap in a wall. A straight line goes on past its end until it meets another line within `--opening` (3 m by default), and that closes the gap. A line that turns at a corner onto a long line is a corner of the building, and does not go on. `outline` says how many openings were closed, the widest, and how much of the outline runs on a drawn line. Below 60% the outline is mostly made of closed gaps: look at the picture.
- **Look.** `--out area.png` draws the chosen lines in grey, the outline in red, voids in blue, recesses in orange and attached spaces in purple. If the outline crosses a gap it should not, lower `--opening`. If it leaks inside, the gap is wider than `--opening`: raise it, or add the style that draws the glazing.
- **One building of several.** `--region` takes the box round it; `others` in `left_out` lists the other closed shapes.
- **Voids.** A space inside the floor is a void when the sheet marks it: a label that says void, shaft, courtyard, atrium or light well (also חלל, פיר, חצר), a cross drawn corner to corner, or a `--void x,y` you name. The space round the mark is measured, unless that space also holds a room's stated area: then the void is listed as not closed by the lines (`basis` says why) and the room stays in. Where the label states an area and the lines close something else, the stated area is used, and `basis` says so. Voids under `--min-void` (1 m²) stay in the net area. A lift shaft is a shaft: take it back into the net area if the owner counts it.
- **Sections and riser diagrams.** A section has no floor area. When three or more spaces run across the whole outline one over another, `area` reads them as storeys: no void word or cross in a storey band is taken off, and `warnings` says so. A lone strip across the outline, such as a corridor, is not taken off for a void word in it either: `basis` says why. If the owner says it is a void, pass `--void x,y`; if the sheet is a plan read as a section, pass `--view plan`; for a section of one or two storeys, pass `--view section`. Report a floor area from a plan, never from a section.
- **Recesses.** A notch closed on three sides and open to the outside, such as the gap between two wings, is not in the gross area. `recesses` gives its area and `with_m2`, the area with the notch closed across its mouth. Report both, and ask the owner which one they mean.
- **Attached spaces.** A stair, ramp or yard drawn against the building with single lines is left out of the gross area; walls are drawn with two lines. `left_out` gives its area and the area with it. When such spaces would be a quarter of the floor or more, the walls are taken to be single lines, and nothing is left out.
- **Each named room.** `spaces` lists every room a label sits in, with or without a written area: `area_m2` inside its walls and, for walls drawn as filled bands or knock-outs of one thickness, `centre_m2` to the wall centre lines. Give the one the owner asked for.
- **The rooms check the scale.** Labels that state an area (`12.50 m²`, `12.5 מ"ר`) are read inside the outline and summed under `rooms`, and each is compared with the room it sits in. When three or more rooms match their label, the scale is confirmed. When most rooms measure one factor off their labels, `warnings` names the scale that factor implies. A label that states the floor's gross area is compared directly.
- **Precision.** The outline is found on cells of about half a point, and `precision` gives the error that may come from that. Report the area to the nearest square metre.

## What does the sheet say about …?

```sh
drawing-axi labels plan.pdf --match 'פתח|opening' --each
drawing-axi labels plan.pdf --region 200,80,700,120 --each --full
drawing-axi labels plan.pdf --sizes
```

`--full` adds the text as the file stores it, wherever decoding changed it.

If `text_status` says font text is unreadable, some or all font labels on that page are missing from the results. Readable labels still appear. `summary` says how many under `not_read` (`font text: ...`), and a legend row whose caption is among them is not named. Ask for a PDF re-exported with selectable text before relying on a missing label or size.

If `text_status` says the character map is unreliable, the letters that did decode may be the wrong letters. `labels --each --full` marks each of them with `stored` `unreliable`. `tags` and `legend` leave those labels out of a series name. Ask for a PDF re-exported with selectable text before counting a series or a legend row from that page.

If `text_status` says stroke-font text lost letters, the PDF writer left a space for letters its code page lacks, and the labels marked `unreliable` are partial words. No legend row, symbol name, tag series or `--count` is taken from them. `legend`'s `unread` line gives the layer and place of each legend row whose caption is marked: read the caption on `drawing-axi render <file.pdf> --region <x0,y0,x1,y1>`, then `drawing-axi measure <file.pdf> --group <name>=<layer>` with the name you read. In a legend that writes each row in two languages, `named_by_line` says which rows were named by the whole line under or over their marked caption; check one on `render`, or run `legend --level-captions` to leave them unnamed.

## The scale looks wrong

```sh
drawing-axi scale plan.pdf
drawing-axi measure plan.pdf --layer SEWER --scale 1:50
drawing-axi measure plan.pdf --layer SEWER --pt-per-m 27.78
```

`pt_per_m` is the factor the measuring commands use. Compare it with `scale_bar_pt_per_m`, which comes from the bar's measured length in `scale_bar_length_pt` and its distance in metres. `scale_bar_label` shows the printed label when found. If the bar has no readable label with units, the distance in metres is inferred from the nominal ratio and the measured length. A bar that differs by more than 2% needs a separate drawn dimension to confirm it. The check looks for a horizontal or vertical dimension with a label in m, cm, or mm and a line crossing each end. Its factor must agree with the bar within 1%.

For a sheet marked `1/8" = 1'-0"`, `scale` reports `1:96` and `measure` returns metres. A pipe size such as `1/2"` on its own gives no scale.

A caption that names a graphic bar, such as `VISUAL SCALE 1:50` or `GRAPHIC SCALE`, is the template's bar and is never the sheet's scale. When that is the only ratio, `scale` fails with `scale_unknown` and names the caption. When the sheet states more than one ratio, the one nearest the largest view is used and `conflict` names the others; a caption that names a detail or section (`detail`, `section`, `enlarged`, `typical`, `פרט`, `חתך`, `הגדלה`) is used only when every caption names one. Each pipe length then carries `scale_warning`. Use `render` to locate the view, then measure it with `--region` and its own `--scale`. To total the main plan, use `--exclude` for any enlarged detail that repeats a run. `summary` does that itself when it can match each other caption to one drawn view, and lists those views under `views`, each at its own scale. A detail or section is left out of the lengths, symbol counts and floor area. A second plan at another scale is added to the lengths, the symbol counts (sized at its own scale) and the floor area and rooms, and each total says so. In the `--save` JSON, its runs are listed in `runs` with their own `scale` and a `note`, and a detail's are not listed. When `summary` still marks the total provisional, it could not tell the views apart: exclude them yourself. A section titled above a separate ratio, such as `SECTION A` over ` 1 : 25`, counts as a section, and two sections at 1:25 do not outvote one plan at 1:50. `--scale 1:N` fixes the plan's ratio and still keeps the details apart.

A general sheet whose title block says `As indicated` often states no ratio but a graphic bar's caption, so `scale` and `summary` refuse it and say so. Run `overlap <general.pdf> <detail.pdf>` with a detail of the same floor that states its scale: without `--scale`, `overlap` places the detail and reads the general scale from the fit, and `general` names it, such as `1:100 from the fit of b.pdf (stated 1:50) at 0.5001`. Then run `summary <general.pdf> --scale 1:100`. Ask the owner only when no detail fits.

To measure the factor yourself, take two points a known distance apart from `runs` or `labels --each`: points between them, divided by the metres, is `--pt-per-m`.

## A file is refused

```sh
qpdf --decrypt in.pdf out.pdf                     # encrypted
qpdf in.pdf out.pdf                               # damaged
qpdf --stream-data=uncompress in.pdf out.pdf      # unsupported filter
```

Then read `out.pdf`.

## Lines on no layer

```sh
drawing-axi layers plan.pdf --page 2
drawing-axi runs plan.pdf --page 2 --layer '(no layer)'
```

Ink that is on no layer is listed as `(no layer)`, and can be measured by that name.

## A sheet in greys

```sh
drawing-axi layers plan.pdf --page 2 --split --by style
drawing-axi measure plan.pdf --page 2 --layer '(no layer)@#000000 w1.00 solid'
```

Some offices plot with no layers and in greys only, so colour does not tell systems apart either. Two systems in one grey still differ by line width or dash. `--split --by style` gives one row per layer, colour, line width and dash, named as the measuring commands take it: `(no layer)@#666666 w0.70 solid`, `(no layer)@#666666 w0.35 dash6-3`. The width is in points, to a hundredth; the dash is the pattern's on and off lengths in points. Pass a row's name to `measure`, `runs`, `symbols` or `render` with `--layer`, or in a `--group`; quote it, since it holds spaces. Part of a style picks more: `w0.35` alone takes every dash at that width, and `dashed` or `solid` alone takes every width. Look (`render`) before you trust a style to be one system: a CAD program may plot a linetype as separate solid dashes, and then that line shows as solid.

## Pipes drawn as filled bands

```sh
drawing-axi layers plan.pdf --by fill
drawing-axi measure plan.pdf --group 'SAN=(no layer)@#ff7f00 band' --group 'DR=(no layer)@#8000ff band'
```

Some programs export a pipe as a thin filled shape as wide as the pipe, or as two half shapes side by side, often outlined in thin black, instead of a line. drawing-axi reads each straight band in a colour that is not grey or near white as a line along its middle, as wide as the band to a tenth of a point, with the style word `band`: `(no layer)@#ff7f00 w9.10 band`. The two halves of one pipe become one line as wide as both. A piece shorter than six times its width counts only as one of two halves, so a ring round a joint or half a round symbol is left out. At a bend or a branch, the ends are carried through the fitting to where the middle lines meet. A band run shorter than `--min`, such as a stub from a wall to a riser, is still measured when its width is a standard pipe size and it is at least 3 times as long as it is wide; `settings` says how many stubs that adds. Grey bands (walls, poché, scale bars) stay fills.

`layers --by fill` lists only these pipes, one row per colour and width, with the width on the ground as `diameter_mm` (the pipe's outside diameter, to a millimetre or two) and the code or caption beside the legend swatch of that colour as `legend`. `info` says when a sheet has them. `legend` pairs a filled swatch with its caption as it pairs a sample line, and a code of two letters such as `DR` counts beside a swatch. Pick a system by colour with the word `band`, and one size by adding the width. A size label beside a band pipe counts from the pipe's edge, not its middle line.

### Colours the legend does not show

```sh
drawing-axi layers plan.pdf --by fill
drawing-axi measure plan.pdf --bands
drawing-axi measure plan.pdf --group 'CW=(no layer)@#0000ff band+(no layer)@#000080 band' --bands
```

Offices often draw a pipe in a colour the legend does not show: a second blue for water, a second green for sewer. Such a band is still pipe, and is never left out. `layers --by fill` gives its rows the legend `not in the legend`, and lists each such colour once under `not_in_legend` with its run length, the legend swatch nearest it by hue (`nearest`, a hint and never a pairing), its length by pipe size, read from the band's width (`sizes`, such as `Ø113 197.7 m; Ø60 29.5 m`), the pipe labels written on it (`labels_on`; `--save` lists every one under `labels`), and the legend system those labels name (`named`). `unlisted` says how many of these colours, and how many metres, have no label of their own on the sheet. A pipe label is text that states a size or a system the legend shows; a room's name, or a slope alone such as a ramp's, is not one. A label with a leader line drawn from it, such as a riser's framed label in a shaft, goes to the colour the leader ends on, even when it sits beside another pipe; a frame drawn round a label is not a leader. Every other label goes to the one colour it fits best beside a run. A colour no label names keeps `named` empty: look for the same colour on the set's other sheets, where its labels may name it, and say so when you file it. `named` reads like `CW, 5 of 5 labels`: the legend code whose code or caption words the labels share, and how many of the colour's labels say so. A word that fits a few systems alike names them all (`SAN, SAN-G or SN-B`); `named` is empty when no label names a system, or when they disagree. `measure` names every band colour that no group takes in `bands_left_out`, with its length and whether the legend shows it. `--bands` adds a group for each of them: colours the legend names join under its code, and every other colour is a group of its own, named `#rrggbb not in the legend`. Put a colour in the group `named` gives (`--group CW='(no layer)@#0038a8 band+(no layer)@#0000ff band'`) and say so; a single label is weak evidence, so look at one of its runs with `render` first. Where `named` is empty, read `labels_on` and `runs_with`. `runs_with` says which named system runs beside that colour and for what share of its length, for example `runs with CW for 82% of its length`; a second system follows after a semicolon. Beside means parallel, with at most 8 mm of clear paper between the pipes' edges. A system is listed only when that holds for at least a tenth of the colour's length, at most three systems, the longest share first. The named system is one the legend shows, or one another colour's own labels name. It is a suggestion for the owner, not an assignment: offer it and say so, and do not file the colour under that system until the owner agrees. Where `named` is empty and nothing runs beside the colour, keep it as its own system and say so. `resembles` names the one legend system whose swatch lies within `--resemble-within` of the colour (default 30), and is `-` where none does, two or more do, or the colour is a grey or black. The distance is the one `nearest` ranks by: degrees of hue apart, plus 60 for each unit of saturation and 15 for each unit of brightness, so 30 takes a lighter or darker shade of a legend colour, or a hue a twelfth of the wheel away, and not the next hue a legend uses (red and orange, blue and cyan, 60 apart). The `resemblance` line names each colour within the distance of two or more systems, with each distance, as a question for the owner, and `--save` keeps each system within the distance as `near`. Both are printed when `--resemble-within` is given (`--resemble-within 30` for the default), so that the output read without it is as it was; `--save` always keeps them apart from the rows, so that each saved row reads as it did: at the end of the file, `resembles` lists each colour that any swatch lies near, with `resembles`, `within` and `near` (each system within the distance), then the `resemblance` line. `summary` gives the same `resembles` on each `unassigned` colour, by the legend systems it names. It is a suggestion with its basis, never a label: file such a colour with `bill --assign '#rrggbb=<system>'`, and say in the answer that it is filed by resemblance; `bill` writes it so. An office whose legend uses near shades for different systems sets a smaller distance; `--resemble-within 0` turns it off. On a sheet with no legend colour, `resembles` is not given; with `--resemble-within` given, the `resemblance` line says no legend colour was read. On a sheet whose legend is filled swatches, `layers --split` gives every colour, lines too, a `legend` column: the swatch's code, `not in the legend` for a colour that is not grey, or nothing for a grey.

### Sizes of band pipes

A band is as wide as its pipe, so its width at the sheet's scale is the pipe's outside diameter. `measure` cuts a band run where its width changes, as at a reducer, and gives each size row the diameter most of its length is drawn at (`od_mm`). A band run that no label sizes takes the standard pipe nearest its diameter, within 8%, among the kinds of size the sheet writes: inch (`1 1/2"` is 48.3 mm, `2"` 60.3, `3"` 88.9, `4"` 114.3), metric outside diameters (`Ø110`, `Ø160`) or DN. Its basis is `width`, and the row's `width_m` says how much of it was sized that way. `band_widths` says where labels and widths agree and where they disagree; a disagreement is for the owner to settle, and the label stands. A label or a touching run never sizes a band more than twice as wide as its pipe, or under 45% as wide (half of a pipe drawn in two halves still fits): a band three times as wide as a 2" pipe is a main, a duct or a sleeve that a branch's label sits beside, not that branch. Such a band stays `unsized`, and `band_widths` says how many metres were left so and at which diameters (`581.9 m of band runs are left unsized: no standard pipe is 194 mm, 392 mm across`). Look at it with `render` before you count it: report it as its own row, not under a size, and never add it to a size's total. A size written alone (`Ø2"`) or in a caption counts beside a band pipe without `--plain`, unless a riser tag claims it: beside a line it may be a fixture's, but a band is pipe. Text in a right-to-left script is stored as it is seen, so `Ø160 -1%` after a Hebrew caption reads `%1- 160Ø`; both are read as Ø160 at 1%.

## A building drawn again on its own sheet

```sh
drawing-axi overlap site.pdf building.pdf
drawing-axi summary site.pdf --exclude 120,465,420,500 --save site.json
drawing-axi overlap site.pdf building.pdf --general-summary site.json --save overlap.json
```

Use `--general-summary` to reuse the saved exclusions or repeat `--general-exclude` in general sheet points.
Check `general_excluded` before billing.

A set often has a general plan at 1:100 and each building again at 1:50, sometimes turned on its sheet. Measuring every sheet and adding them counts the shared pipe twice. `overlap` places each detail sheet on the general sheet from the lines they share, or, for an enlarged plan whose grid lines and pipes stop at its own edge, from where those lines cross, and states the fit: the scale found against the stated scales, the turn, the shift, the share of the detail's lines within 0.5 mm of a general line (`close`), and their RMS distance. A sheet is placed at a `close` of 20% or more, at a scale within 10% of the stated one, over a box of at least 1% of the detail sheet. A fit that `fits` calls collapsed places nothing: a sheet that is one long line, or one turned or scaled wrong, can fit everywhere along one general line. Then, per system, it gives the general sheet's length (`general_m`), the detail's (`detail_m`), the part drawn on both (`shared_m`), the part on the detail only (`only_m`) and the net (`net_m`). Name several detail sheets in one command: each nets against the general sheet and the detail sheets before it, so two buildings that meet count their shared corridor once. The takeoff is `net_m`: the general sheet after exclusions, plus only what no earlier sheet draws. Systems are the band pipe colours, matched by colour at any width; on a sheet of lines, every layer and colour; or the groups you name with `--group` and `--layer`. `--save` writes every run with its ends on both sheets, and the transform that lays a detail point on the general sheet. A sheet that is not placed says so, and its pipe is left out of the net: check both scales with `scale`, and look at both sheets with `render`. Pass `--exclude` for a detail sheet's legend when its samples are pipe-coloured.

## One bill for a set of sheets

For a layer such as WATER with a single off-colour run labelled W-3", try `drawing-axi bill F1=first.json F2=second.json --literal-layers --save audit.json --xlsx draft.xlsx`. Check the `literal_layers` entries against the run labels before delivery. Keep the broad name WATER. A shared prefix in `layer_review` calls for inspection on that floor. Resolve conflicts and check overlap before assigning anything.

```sh
drawing-axi summary site.pdf --exclude 120,465,420,500 --save site.json
drawing-axi summary building.pdf --save building.json
drawing-axi overlap site.pdf building.pdf --general-summary site.json --save overlap.json
drawing-axi bill G=site.json G=building.json --overlap overlap.json --xlsx bill.xlsx
drawing-axi bill --check bill.xlsx
```

When the owner wants one workbook for several sheets, save each sheet's summary and run `bill` instead of writing a script. Name each summary's floor before `=`, such as `B1=b1-floor.json B1=b1-ceiling.json B2=b2.json`; without one, a sheet's floor is its file name. Pass each floor's saved `overlap` with `--overlap`: a detail it places, sharing 10% or more of its length, counts that pipe once, taken off the size it was measured at, or off a row of its own when no saved run of the summary holds it. A view at the general sheet's scale, such as a ceiling over its floor, counts what it shares once however little that is; a detail at another scale sharing less than 10% shows other pipe, and its rows stay apart. Pipe whose building or floor is open, such as a link both buildings' sheets draw, is one pipe no floor takes yet: run `summary <file.pdf> --open '<name>=<x0,y0,x1,y1>' --save <sheet>.json` on each sheet that draws it, under one name, and `bill` counts it once, at its longest measure and in no total, lists it on `Gaps` as `open pipe`, and asks the owner whose it is; once the owner says, save that floor's summary without `--open`. To leave a key plan, legend or title block out of a sheet's rows, run `summary <file.pdf> --exclude <x0,y0,x1,y1> --save <sheet>.json` again and then `bill --force`: the `Coverage` sheet names the boxes left out, and the workbook stays the one `bill` wrote. The summary's `excluded_pipe` line says how much measured pipe the boxes hold, and `Coverage` gives it per sheet (`left_out_m`, `left_out_pct`): a box round a key plan holds a few percent; one that leaves out the whole drawing leaves the floor with no metres, which `--rows` cannot add. The workbook has four sheets. `Bill`: a row per floor, system and size in the legend's words, with `item`, `unit`, `quantity`, `labelled_m`, `counted_once_m`, an empty `unit_price` and a `total` formula, then each floor's total and the set's as formulas. `Coverage`: each sheet's own length, `general_m`, `detail_m`, `shared_m` and `net_m`. `Unassigned`: colours no legend names, in no total. `Gaps`: each sheet's scale and settings, the layers of each system, unsized pipe, checks that did not pass, and each fit. Its `coverage` check fails when a floor has several sheets and an overlap does not place each one; the bill is still written, with each sheet counted whole. It fails too for a sheet netted on another floor's general sheet, or a floor with two general sheets: net every sheet of a floor in one `overlap` call with that floor's general sheet, and when the general sheet arrives after the others were measured, run `overlap` again with all of them, sheets from earlier work included. `bill` files a colour the legend leaves out under the system its own pipe labels name, when two or more labels across the set, such as `CW-P2-Ø40` and `CW-P2-Ø32`, all give one code, and says so in `assigned_by_labels`; file another with `--assign '#rrggbb=<system>'`, which also wins over the labels (one that files an unlabelled colour under the system its summary's `resembles` names is written `filed by resemblance`, with the distance, and the answer says so), or a layer with `--assign 'LAYER=<system>'` (any key `measure --group` takes). Add counts, tags and vertical runs from a CSV with `--rows rows.csv`: a header line naming `floor`, `description`, `size`, `unit`, `quantity`, `basis`, `remarks`, and `to` set to `gaps` for a gap row with `item` and `detail`. A row in metres, its unit spelt `m`, `m net`, `lm`, `מ' נטו`, `п.м.` or `م` alike, joins its floor's total, but only for a floor no summary measures, or with `basis` `vertical` (a riser height) or `stated` (a length written on the sheet): a floor's plan lengths come from its summaries, and a length measured in a script is refused. Never add pipe you would warn the owner off to the totals: name it with `--outside '<group>=<reason>'` (a system, or the colour or layer `--assign` files), or give a `--rows` row its reason in an `outside` column, and it stays in the bill with a subtotal of its own, in no total, so the last row is the quantity the answer gives. `--outside` is only for unverified or background lines: a system the legend names needs an explicit scope exclusion. A group you named as unverified, unapproved or background is refused until `--outside` or `--in-total` says which it is. For a file of several pages, save one summary a page with `summary --page` and give them all: a picture-only page is listed on `Gaps` as `not measured`, with its page, so ask for its CAD plot or read it off `render`. `--lang he` writes Hebrew headers, right to left. A floor named as a range, such as `6-9=b6.json`, counts each storey: its rows stay per storey, and a `Summary` sheet counts each item for the building by formulas on the `Bill` cells; `--storeys '<floor>=<n>'` sets a larger count, so never multiply in a script. A sheet that stands for one storey is named by that storey, not by a range with `--storeys` of 1, which is refused. Pass the saved summaries and overlaps as they are: `bill` refuses one changed after `--save`, also with `--force`. Put any other sheet the brief asks for, such as risks or open questions, in a CSV whose first line is its headers and pass `--sheet '<title>=<file.csv>'`, so the whole workbook comes from `bill`. A title the brief names stays as the brief writes it, even one of the bill's own, such as `Coverage`: the bill's sheet then takes ` (drawing)` (` (שרטוט)` with `--lang he`), or the title `--own-title '<own>=<new>'` gives, and the output's `retitled` and the answer name it. Hand in the workbook `bill` wrote unchanged: it carries a stamp of its cells, and `bill --check bill.xlsx` passes it, or fails one a script wrote, rewrote or added a sheet to, naming the sheet; widths and fonts may change.

Check each filed selector against its summary. A uniform direct size now carries into the bill with the labelled length. If any run lacks that direct label, or the sheet is a netted detail, inspect individual runs before reporting a size.

Use `--outside` on an `--assign` filing when a label attached to the run identifies the system or the owner identifies it and you give `--confirm '<system>'`. Otherwise leave the colour unassigned and ask the owner.

For a legend system from another trade, use `--bill-scope '<scope>' --outside-legend '<system>=<other scope>|legend: <caption>'`. Quote a caption that names the other scope, or use `note: <quote>` with a saved drawing note that names both the system and the other scope. Read a code and its words beside the same legend sample as one caption. Quote the words or the combined caption. A bare alphabetic code needs a link to the scope in the legend. Hebrew words can carry a one-letter prefix or a clipped final letter. A code with a zone word needs a scope caption on that colour that also names the zone. A caption naming another trade or the bill’s own scope blocks the exclusion. When using `summary --legend`, include the whole sample and caption for each row and every row that shares a colour inside the box. The bill, its answer and `bill --check` list the colour, every caption and the reason.

To repeat the building length on a `--sheet`, use a `building_total_m` column or a labelled total row with units. Use the answer’s `building_total_m` and raise every discrepancy named in the answer before pricing. If a style selector takes part of a legend colour, review the remaining styles and their metres on Unassigned. File one with `--assign` and its full style selector once identified.

When handing in two workbooks for one takeoff, run `drawing-axi bill --check public.xlsx --against flats.xlsx`. Both stamps must pass. The check refuses repeated approved measured rows from the same drawing page. Keep shared rows in the other workbook's outside subtotal if the owner needs to see them.

## Fit a bill to the reader

Compare `properties_bytes` with the number of uncompressed bytes the reader accepts. The JSON alone is smaller. For a reader that accepts 32 MiB, run

```sh
drawing-axi bill G=site.json --answer-limit 32 --xlsx site.xlsx
drawing-axi bill --check site.xlsx
```

The default is 16 MiB. A larger workbook can pass the check with `answer_over_limit: true`. If `bill` reports `too_large`, review the three largest tables. File identified colours with `--assign`, leave a legend or title area out with `summary --exclude`, or adjust `--ask-over` if the owner agrees. You can also bill floors separately and compare the workbooks with `--check --against`.

## Ask about a colour

Check `set_aside` in the saved summary first. The Unassigned sheet shows these annotation strokes below the total. A pipe crossing the lettering may still need a question. If the picture contradicts a classification, compare with `drawing-axi summary site.pdf --keep-drawn-text`. Use `--aside share=100` to keep every unmatched stroke.

For note boxes, inspect the `note frame` rows in `set_aside`. Two lines of page text or comments suffice, as does one line covering half the outline. A measured run inside or touching the outline, a labelled side or a legend colour protects it. Try `--aside notelines=3` on both `summary` and `overlap` to raise the multiline threshold. Compare with `--keep-drawn-text` to see what was removed.

When a picture confirms the remaining outline is a border, record why.

```sh
drawing-axi summary outlines.pdf --system R=ROUTE --save outlines.json
drawing-axi bill G=outlines.json --not-pipe 'BOX@#0040d9=Border around instructions' --xlsx outlines.xlsx
drawing-axi bill --check outlines.xlsx
```

Read `outline_proof` in each saved summary. The closed metres must cover at least 90% of the drawn length of this colour on every floor, across all layers. A size, system label or legend match rules it out. On refusal, leave the row unassigned and ask. On acceptance, check the reason on Unassigned and the `not_pipe` note in the answer. The bill totals stay the same.

Save the [owner labels](../README.md#owner-labels) in `words.json` and use them when writing the bill.

```sh
drawing-axi bill G=site.json --owner-labels words.json --xlsx priced.xlsx
drawing-axi bill --check priced.xlsx
```

Even without a file, match each colour to its `ask_selectors` rows. Follow `answer_row`, counting the answer table from 1. A null means the line was left out or the older workbook has no link.
Read the linked line’s `kind`. A `note` names a colour filed by the legend, filed by resemblance or labelled below the threshold. Ask only about `ask` lines and the remaining codes in `must_ask`.
Read the length once from the stamped answer at `answer[row.from.table][row.from.index].floors`, even when several selectors share it. Unnamed framed kinds have no table link.
Use `colour_name` for the colour and `purpose` for the layer. A purpose may itself contain parentheses. The answer’s `colour_names` includes names with no measured row.
To use exact colours, add swatches such as `"palette": {"teal": ["#007ca5", "#00a57c"]}` to the file and give `bill --colour-within 0`. Otherwise the default naming distance is 128 in 8-bit RGB.
Keep the selector for filing. Give the owner the label and the measured length, then ask what the layer represents.
For example, “The pink outline measures 8 m on the ground floor. What does it mark, and should we include it?”
If the workbook already exists, `drawing-axi bill --check priced.xlsx --owner-labels words.json` gives the labels without changing the file.

## How many of each room, per floor?

```sh
drawing-axi bill G=site.json G=building.json --overlap overlap.json --rooms --xlsx rooms.xlsx
```

When the owner asks for fixtures and a sheet shows rooms but no fixture symbols, give its rooms by name and count. `--rooms` adds a `Rooms` sheet: each room name the summaries read, its count per floor by named closed spaces, and the building's count by storeys, with sheets of one floor netted through their overlap. Names that read as codes (no word of three letters, or a pipe size) are left out and named in `rooms_left_out`; when the sheet names rooms by short codes such as `WC`, give `--room-names 'WC|Bath'` to count exactly those. If the closed spaces only hold equipment, give `--room-names ''`. When `bill --labels` flags a room label that sits near a symbol or is counted on another floor, check whether it needs a quantity row on this floor.

## A comparison workbook from two CSV tables

Put the following files together. Each compares two revisions for one area. The first data row is the figure to show on the opening sheet.

```sh
printf 'item,a,b\nPanels,10,12\n' > west.csv
printf 'item,a,b\nPanels,8,8\n' > east.csv
```

Save this as `layout.json` in the same folder.

```json
{
  "title": "Revision check",
  "summary": {
    "name": "Overview",
    "title": "Panels by area",
    "note": "Counts from the two revisions",
    "callouts": [{"label": "Scope", "text": "West and east areas only."}],
    "figures": {
      "heading": "Revision totals",
      "columns": [
        {"header": "Area", "kind": "item"},
        {"header": "First", "kind": "count", "tint": "a"},
        {"header": "Second", "kind": "count", "tint": "b"},
        {"header": "Delta", "kind": "difference", "of": ["First", "Second"]}
      ],
      "rows": [
        ["West", {"sheet": "West", "row": 1, "column": "A"}, {"sheet": "West", "row": 1, "column": "B"}, null],
        ["East", {"sheet": "East", "row": 1, "column": "A"}, {"sheet": "East", "row": 1, "column": "B"}, null]
      ]
    },
    "findings": {"heading": "Review", "rows": [{"label": "West", "text": "Check the two additions."}]},
    "links": {"heading": "Source tables"},
    "legend": "Zero means the two counts agree."
  },
  "sheets": [
    {"name": "West", "title": "West area", "back": "Overview", "csv": "west.csv",
      "columns": [
        {"csv": "item", "header": "Item", "kind": "item"},
        {"csv": "a", "header": "A", "kind": "count"},
        {"csv": "b", "header": "B", "kind": "count"}
      ]},
    {"name": "East", "title": "East area", "back": "Overview", "csv": "east.csv",
      "columns": [
        {"csv": "item", "header": "Item", "kind": "item"},
        {"csv": "a", "header": "A", "kind": "count"},
        {"csv": "b", "header": "B", "kind": "count"}
      ]}
  ]
}
```

```sh
drawing-axi workbook --layout layout.json --xlsx comparison.xlsx
```

Open `Overview`. West shows +2 and East shows 0. A figure reference uses a sheet name, a body row counted from 1 and a displayed column header. Adding title or note rows leaves the reference pointing to the same data. Use `null` in the computed position. The figures table fits up to eight columns. Each link opens the corresponding source sheet, and `back` in its title row returns to the overview.

## Changing the drawing

`edit` writes a new PDF. It never replaces the file you name. Pass `--check` to read what changed, and `--save` to write that same record as JSON. Confirm from the check. Render only when the check is not enough.

```text
drawing-axi edit plan.pdf --ops ops.json --out edited.pdf --preview --save preview.json
# Review the changes in preview.json. Use its output sha256 as DIGEST.
drawing-axi edit plan.pdf --ops ops.json --out edited.pdf --expect-sha256 "$DIGEST" --save edit.json
```

`ops.json` is a list of operations, or `{"ops": [...]}`. Places are sheet points. A region is a box or a polygon, such as a revision cloud's corners.

Name a region on `restyle_run`, `delete_run`, `reroute`, `delete_markup`, `erase_ink` or `remove_annotations`, or draw an `add_cloud`, so the check can group the work. For each of those places, `check.regions` lists labels whose text changed (`old` and `new`), pipes whose outline gap changed (`old_gap` and `new_gap`, in points), lines added and deleted, and flow arrows added. `check.outside` lists any of those that fall in no named region or cloud. `summary` is `none` when that place has nothing of the kind. A removed label has `new` `none`. An added label has `old` `none`. A curve is one line; `points` is how many vertices it has. A line that only crosses another does not count as that line, so a reroute still lists each outline it removed and each straight run it added. An arrow's `to` is its tip and `from` is the middle of its base.

When the outside summary is not `none`, the edit changed the sheet beyond the regions and clouds you named. Fix that before treating the file as done.

Some exports draw a whole system as pictures: `info` counts them under `pictures`, `render` shows the pipe, and `delete_run` finds no line there. Move such a pipe in one edit: clear its colour from the old route, then draw the new one.

```json
[
  {"op": "erase_ink", "color": "#00c8ff", "region": [[300, 110], [520, 110], [520, 130], [300, 130]]},
  {"op": "add_polyline", "points": [[300, 120], [300, 180], [520, 180], [520, 120]], "color": "#00c8ff", "width_pt": 0.5}
]
```

Keep the region close around the old route: every pixel of that colour inside it goes, other pipes of the same system too. The result names each piece cleared, how wide the ink was, which is the width to draw the new line with, and where the ink goes on past the region, which is where the new line joins. The colour and places come from a sharp `render --region`; a wrong colour is refused with the colours that are there. `--keep-out` reads lines, not pictures, and says so when a picture lies on an area.

To test a new path against walls, doors or fixtures, list them once as `[{"name": "shaft", "region": [300, 120, 340, 180]}]` (a box or points, with `holes` for a part such as a door) and pass `--keep-out areas.json` with `--check` on every try, in place of a script of your own. An area is clear when `after_pt` and `unchanged_pt` are 0 and `enters` is `none`; `crosses` names the unchanged runs the new path crosses that the old run did not.

To reroute a two-line pipe in one operation, use `reroute`. `from` and `to` are the old centre as `runs` prints it, or `at` is a point between the outlines. `points` is the new centre. Set `like` to a point on the old run, or omit it to copy that run. The new path takes the copied colour, stroke width, dash and outline gap, and a bend is an arc of radius half the gap. Set `width_pt`, `dash_pt` or `gap_pt` only for a value that should differ. `region` removes only the old run inside the polygon, split at its edge, and the part that leaves the region stays. A new line may cross the old run, and the old run may pass under a fixture: both outlines go and the fixture stays. `edit --check` lists the lines removed and added in that region. The same replacement can be `delete_run` and `add_polyline` with `like` in one edit. Put a flow arrow on the new run with `add_arrow`: `along` is a point on the new centre, and `like` is a point on an arrow already on the sheet. The new head copies that arrow's size and style and points along the run the same way. `at` instead of `along` places a copy at a point, pointing the same way as the arrow it copies. `add_text` places the label. `drawing-axi help edit` lists the operations, including `add_text`, `add_arrow` and `reroute`, and the saved JSON fields.
