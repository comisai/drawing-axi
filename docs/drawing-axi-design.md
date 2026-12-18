# drawing-axi: design for Comis

| | |
| --- | --- |
| Status | Built and merged. 0.1.0 passes its tests and the live gate on eight real sheets (2026-11-20). Release and the Comis pack are in the [master plan](drawing-axi-master-plan.md). |
| Date | 2026-11-20 |
| Implementation plan | `drawing-axi-implementation-plan.md` |
| Master plan | `drawing-axi-master-plan.md` |
| Live test | `test/live/drawing-live.mjs`; plans and reports stay outside the repository |

## 1. Summary

An owner sends their chief of staff a tender drawing and asks for a bill of quantities for plumbing and fire protection. The drawing is a PDF plotted from a CAD program. Today a Comis worker reads it with a text extractor and a rendered image. It sees no layers and no pipe labels, so it measures by colour and counts by eye. On a real sheet that produced a bill that was wrong by 30 to 90% on four of six systems; its own notes called the lengths rough estimates and asked for the CAD file.

The file holds much more than the picture shows. It keeps the drawing's named layers, one per system, and every label as hidden text with its position. `drawing-axi` is a command-line tool that reads those. It reports layers, labels, the scale, the length of pipe by layer and size, riser tags, symbols, and which layer each legend line stands for. On eight real sheets every measured system came within 10% of a person's takeoff, in under a second per sheet.

The tool holds geometry and no trade knowledge. Which layer is sewer, what goes in which chapter of the bill, and what to ask the owner belong to a Comis skill.

## 2. What a CAD-plotted PDF holds

These facts were checked on eight sheets from one design office: plumbing and fire plans of a residential project, four basement levels, plotted at 1:100 on 1300 x 900 mm sheets by AutoCAD LT 2026. Each file is one page of 1 to 1.5 MB.

| ID | Fact | Consequence |
| --- | --- | --- |
| F1 | **Layers survive.** Each sheet has 73 to 143 optional content groups, named as the CAD layers were. Content is wrapped in `/OC /name BDC … EMC`. Layers from referenced files keep the file's name as a prefix. | Systems can be told apart by layer, not by colour. |
| F2 | **Stroke-font text survives as comments.** Every text drawn with a CAD stroke (SHX) font is also kept as a square comment whose author names the font technology. It has the text and a box. There are 254 to 1,406 per sheet. A comment has no layer. | Every pipe label can be read exactly, with its position. Text extractors do not read comments. |
| F3 | **Control codes are stored as typed.** `%%C` is the diameter sign, `%%D` the degree sign, `%%P` plus-minus. | Decode them. |
| F4 | **Hebrew stroke fonts take Latin keys.** `mbr, nho erho` is "cold water pipe" typed on an Israeli keyboard. The font draws right to left, so digits and Latin letters inside are stored back to front (`02X002` is 200X20), and brackets face the other way. | Decode by key map, then put digit runs back in order. Latin text on the same sheet must be left alone. |
| F5 | **Older fonts take DOS Hebrew bytes.** They reach the file as Windows-1252 punctuation in the order shown on the sheet. A byte with no Windows-1252 character arrives as the C1 control of its value. Some PDF writers leave a space for each byte their code page lacks, so letters are lost with no mark. | Decode all 27 letters from either spelling. Mark a label unreliable when it shows the loss, or when the sheet does and the label holds a space where a letter may have fallen. |
| F6 | **Font text is in the content stream, and may be useless.** On these sheets the fonts' Unicode maps are wrong, so every extractor prints nonsense for the architect's text. Linetype letters (F, S, HF) are font text too. | Stroke-font comments are the reliable labels. Font text is read, and kept apart. |
| F7 | **Dashes are plotted one by one.** A dashed pipe is thousands of separate strokes: 3,116 on one rain layer. The ink is 20 to 50% shorter than the pipe. | Join the pieces of a line and measure end to end. |
| F8 | **Lines are broken for letters.** A fire line leaves a gap of up to about 8 mm on paper for each F. | Join across gaps that size. |
| F9 | **Plots are off scale.** The printed scale bar's 10 m measures 279.84 points, 98.7% of 1:100. | Take the ratio from the title block, and the factor from the bar. |
| F10 | **A scale bar is lines and hatching.** Two long edges with hatched cells between them, not filled boxes. | Find it by its alternating cells, whatever they are drawn with. |
| F11 | **A label sits beside its pipe.** Label boxes are padded: 13 points for text 8 points high. The pipe passes 4 to 6 points from the box's centre. Pipes of other systems often pass straight through the text. | The nearest line to a label is often not its pipe. A label sizes the line beside it, not the line under it. |
| F12 | **Pressure pipes carry no size along the run.** Gravity pipes are labelled with size and slope every few metres. Fire and water mains show their size at risers. | Unlabelled pipe must stay unsized, not be given a neighbour's size. |
| F13 | **Legend samples are drawn on the system's layer.** The line beside "cold water pipe" in the legend is on the cold water layer. Its colour may differ from the lines in the plan. | Pairing captions with samples maps layers to systems in the drawing's own words. Colour still needs a look. |
| F14 | **Risers have tags.** An identifier with the size written under it, inside one symbol: 155 on one sheet. | Pair them and count per size. |
| F15 | **Files have defects.** One stream in each file declares the wrong length; a common extractor prints errors and carries on. | Trust a length only when the end marker follows it. |
| F17 | **Joined files lose the layer list.** A tool that joins sheets into one PDF drops the catalog's list of layers; each page still names its own layers in its resources. | Learn a layer from the page when the catalog does not list it. |
| F16 | **Some offices send prints, not plots.** Eight sheets from a second office were printed through a PDF printer: the layers and stroke-font labels are gone, and the drawing is 155 lossless picture tiles covering the page. Only the column grid and the leaders are lines, and the labels are font text. | Say how much of the page pictures cover; above half, the drawing is a picture and is not measured. Ask for the CAD plot. Measuring coloured pipe in the pictures is a later feature (§9). |
| F18 | **Some offices plot with no layers, in greys.** Every stroke is on no layer, and nearly all the ink is grey or black, so neither layer nor colour tells systems apart. Two systems in one grey differ by line width and dash pattern. Workers who had only the layer and colour split wrote their own PDF parsers to sort lines by width. | Say when the ink is all greys. Split and pick strokes by line width and dash as well as by layer and colour. |

**What was measured.** The live test (§11) compares run lengths with a person's takeoff of the same project, by system and floor. All 17 comparisons on five sheets are within 10%. The largest differences are 9.7% and 9.2%; half are under 4%.

| Sheet | System | Tool against the person |
| --- | --- | --- |
| Level -1 ceiling | Sewer, gravity | +0.8% |
| | Rainwater | +3.2% |
| | Fire | -3.9% |
| | Sprinklers | +9.2% |
| | Cold water | +2.6% |
| | Drainage | -9.7% |
| Level -2 ceiling | Rainwater, fire, drainage | +6.1%, +1.3%, 0% |
| Level -3 ceiling | Rainwater, sprinklers, cold water | -6.2%, -2.7%, +0.3% |
| Level -4 ceiling | Rainwater, air | -6.1%, -1.7% |
| Level -4 floor | Sewer, sewer under pressure | -5.4%, -5.6% |

The systems range from 3 m to over 600 m a sheet, about 3,400 m in all. The lengths themselves belong to the project and are not printed here.

By size, on the level -1 ceiling: sewer Ø160 came to 101% of the person's figure, sewer Ø200 to 123%, and fire 3" to 101%. Rain Ø200 came to 74%, with the rest of that pipe left unsized.

**Limits of this evidence.** All eight sheets come from one office and one project. The person's takeoff is older than the sheets by nine months. The layers for each system were chosen with the legend and the person's totals in view. Drawings from other offices are the first thing to test next (master plan M8).

## 3. What Comis and the AXI principles require

### 3.1 Comis

- **Bash is the interface.** A capability is a command plus a skill. Comis prefers an AXI to a general CLI, and writes a new AXI only where no CLI or MCP path exists. None exists for this: the open-source takeoff tools found are desktop programs, and the AXI catalog holds no drawing tool.
- **Skills hold domain knowledge.** The tool measures. The skill knows what a bill of quantities is.
- **Claim nothing unmeasured.** A length the file does not support is absent, not estimated. A run with no size is reported as unsized.
- **Every dependency is attack surface.** One runtime dependency, pinned exactly, as in the other Comis AXIs.
- **Input is untrusted.** A drawing comes from outside. Its text reaches a model.
- **Commands have a deadline.** Comis sets `COMIS_DEADLINE` for every shell call.

### 3.2 The ten AXI principles

| Principle | Here |
| --- | --- |
| Compact TOON output | Every command; the official encoder, pinned |
| A few fields per row | List rows have three to five fields |
| Truncation with the size and a `--full` hint | Long text is cut with its length; rows dropped to fit are counted |
| Total counts | "14 of 134 layers" |
| An explicit empty state | "0 labels match", with what to try |
| Structured errors on stdout, exit 0, 1, 2 | `message`, `code`, `usage`; 14 closed codes |
| A home view with live data | The PDF files in the working folder, with pages, sheet size, layers and comments |
| Next-step hints | One to three `Run …` lines, each a real command |
| Short help per subcommand | `--help` and `help <command>` from one command table |
| No interaction | Flags only; nothing is read from stdin |

## 4. Options considered

| Option | Verdict |
| --- | --- |
| A. The general document tools: `pdftotext`, a table extractor, OCR, a rendered image | Rejected. None reads layers (F1) or comments (F2). This is today's route and the cause of the wrong bill. |
| B. A vision model on the rendered sheet | Rejected as the main path. At sheet scale the labels are a few pixels high, and a picture cannot be measured. Kept as a check: `render` draws a crop for the model to look at. |
| C. A Python script inside a skill, on the PDF library already in the workbench | Works: the first prototype was this. Rejected because a skill script is not versioned, attested or tested as a product, and each install would carry its own copy. |
| D. An AXI on a general PDF library | Rejected. The library's drawing-operator list is an internal format that changes between versions; it brings tens of megabytes and an optional native canvas package into the pack's lock. |
| **E. An AXI with its own small PDF reader** | **Chosen.** The tool needs a narrow slice of PDF: objects, cross-reference data, Flate, path operators, optional content and comments. That is about 1,400 lines. Where the reader refuses a file, the error names the `qpdf` command that rewrites it, and `qpdf` is in the Comis workbench. |
| F. Read DWG or DXF instead | Later. It is the better source when the CAD file is at hand, but tenders hand out PDFs. |

## 5. Architecture

```mermaid
flowchart LR
  F[file.pdf] --> P["src/pdf<br/>objects, xref, filters, fonts"]
  P --> X["drawing/extract<br/>strokes, fills, labels by layer"]
  X --> S[Sheet]
  S --> SH["shx<br/>label decoding"]
  S --> SC["scale<br/>ratio and bar"]
  S --> R["runs<br/>join pieces"]
  R --> Z["sizes<br/>labels to runs"]
  S --> T["tags, symbols, legend"]
  S --> V["svg<br/>picture"]
  SH & SC & Z & T & V --> C["commands"]
  C --> O["output<br/>TOON, bounds, text safety"]
```

- **`src/pdf/`** reads a file into objects and decoded streams. It knows nothing about drawings.
- **`src/drawing/extract.ts`** walks one page's content and returns a `Sheet`: every stroked and filled path with its layer, colour, width and dash pattern, in sheet coordinates, and every label.
- **The rest of `src/drawing/`** are pure functions from a `Sheet` to an answer. Each has a unit test against a sheet whose answer is known.
- **`src/commands/`** turn flags into those calls and results into rows.
- **`src/cli/` and `src/output/`** are the AXI runtime shared in shape with `ituran-axi` and `priority-axi`: one command table, strict parsing, TOON with size bounds, text safety.

**Sheet coordinates.** Positions are points from the top-left corner of the page as a viewer shows it, x right and y down, after the page's rotation, crop box and user unit. A picture drawn by `render` uses the same numbers, so a model can point at what it sees.

## 6. Command surface

| Command | Answers |
| --- | --- |
| `drawing-axi` | Which drawings are in this folder? |
| `info <file.pdf>` | What does this sheet hold, and what is missing? |
| `scale <file.pdf>` | What is the scale, and how was it found? |
| `legend <file.pdf>` | Which layer and colour does each legend line stand for? |
| `layers <file.pdf>` | Which layers carry long runs? `--split` shows each colour of a layer; `--split --by style` each colour, line width and dash, for a sheet in greys (F18); `--by fill` only the pipes drawn as filled bands, with their diameter and legend code, and each colour the legend does not show with its own pipe labels and the system they name. An unnamed band colour also says which named system runs beside it, and for what share of its length. |
| `labels <file.pdf>` | What does the sheet say? `--match`, `--each`, `--sizes`, `--source`. |
| `tags <file.pdf>` | Which risers are tagged, with what size? |
| `runs <file.pdf> --layer …` | Where is each run, and how long? |
| `measure <file.pdf> --group name=LAYER+LAYER …` | How many metres of each size in each system? `--bands` adds a group for each band pipe colour no group takes, in the legend or not; a band's width at scale is its outside diameter and sizes it where no label does. |
| `symbols <file.pdf> --layer …` | How many symbols of each kind? `--by style` lists every line style without naming each one; `--region` limits the count to a box. |
| `area <file.pdf>` | How large is the floor? The gross area the walls close, the net area without the voids the sheet marks, the notches and attached spaces left out, and the room areas the sheet states as a check on the scale. |
| `overlap <general.pdf> <detail.pdf>...` | Where does each detail sheet lie on the general sheet, how well does it fit, and how much of each system's pipe do they both draw? Gives the net length per system, so a takeoff of several sheets counts shared pipe once. |
| `bill <summary.json>... --xlsx <file.xlsx>` | One bill workbook for a set of sheets from their saved summaries: rows per floor, system and size with empty prices and formula totals, each floor's overlap counted once, a coverage sheet with its own check, unassigned colours in no total, and the gaps. Extra rows come from a CSV. `--storeys`, or a floor named as a range such as `6-9`, adds a building `Summary` that counts a typical floor for its storeys by formulas on the bill's cells; it takes summaries and overlaps only as `--save` sealed them, and files a colour the legend leaves out by its own pipe labels when they all give one code; `--sheet` adds any other sheet from a CSV; `--outside` keeps an unverified or background line, outside the approved quantity, in no total, with a subtotal of its own, and refuses a system the legend names. |
| `render <file.pdf> --out f.svg` | What does this part of the sheet look like? |
| `help [<command>]` | Flags. |

Flags shared by the measuring commands:
- **Area:** `--region x0,y0,x1,y1` and `--exclude x0,y0,x1,y1` (repeatable). The legend and the title block hold sample lines on the pipe layers, so a takeoff excludes them.
- **Scale:** `--scale 1:N`, `--pt-per-m n`.
- **Runs:** `--gap mm`, `--min mm`, on paper.
- **Output:** `--limit n`, `--full`, `--save file.json`, `--page n`.

A layer is named exactly, or without regard to case when that is unambiguous. `LAYER@#rrggbb` takes one colour of it. Either may end in a line style as `layers --by style` names it: a width in points (`w0.70`), a dash (`solid`, `dashed`, a pattern such as `dash6-3`, or `band` for a pipe drawn as a thin filled band and read along its middle), or both. A style takes only strokes of that width and dash, and no fills. A layer whose whole name looks like a style is still found by that name. Ink on no layer is listed and named as `(no layer)`. A group's name is the caller's own words: 1 to 60 characters, without `=`, a control character or an invisible format character such as a soft hyphen; one command takes at most 60 groups. `summary` names each system from its legend caption with those characters taken out, `=` and `+` too, and passes at most 60 groups: every legend line, then the other colours with the longest runs. Its `colours measured` check names the colours left out. On every sheet, a colour the legend does not name is listed under `unassigned`, with `legend: false`, and is in no system, size, run or total; `totals` gives the assigned and unassigned lengths. A swatch legend's names, which `--bands` and `layers --by fill` use, leave out the same invisible characters. `--save` writes the complete result as JSON for a program to read; stdout stays the bounded TOON summary.

## 7. Behavior

### 7.1 Reading a file

- **Structure.** Classic cross-reference tables, cross-reference streams, object streams, hybrid files and incremental updates. A damaged table is rebuilt by scanning for objects, and `info` says so.
- **Streams.** Flate, LZW, ASCIIHex, ASCII85 and RunLength, with PNG and TIFF predictors. A stream's declared length is trusted only when `endstream` follows it (F15).
- **Pages.** The page tree with inherited resources, boxes and rotation; the crop box inside the media box; the user unit.
- **Content.** Path, paint, colour, graphics-state, text and marked-content operators; form XObjects to 12 levels; inline images skipped. Curves are flattened to eight chords.
- **Refused.** Encrypted files, unknown stream filters, files over 256 MB, pages with more than 12 million path coordinates, streams that decode to more than 256 MB, and a page whose size is not usable. Each error names what to do.
- **Dropped.** Strokes, fills and labels more than one sheet away from the sheet, and labels larger than the sheet: they come from damaged files, and would make later steps walk an absurd area. `info` counts them under `notes`.
- **Not read.** Clipping, patterns and shadings, image contents, and annotations' appearance streams.

### 7.2 Labels

Three sources, kept apart: `shx` (stroke-font comments, F2), `text` (font text in the content stream) and `note` (comments a person added).

Stroke-font text is decoded in this order (`src/drawing/shx.ts`):
1. Control codes (F3).
2. DOS Hebrew (F5), when at least three characters map. Bytes 0x80 to 0x9A are alef to tav, read from their Windows-1252 character or their C1 control; a comment stored as bytes, not UTF-16, keeps those bytes as C1 controls rather than PDFDocEncoding. A decoded label is marked unreliable when a Hebrew letter stands alone as a word in it (Hebrew has no one-letter word; an abbreviation carries a mark, and a grid name is a whole label). A letter written as a `%%nnn` code (F3) reads as its byte, and so reaches the file whatever the writer's code page. When, in 40 or more letters the writer stored directly (not as `%%nnn`), three or more of the eight commonest Hebrew letters (י ו ה ל מ א ר ת, each 5% or more of ordinary Hebrew text) never occur, the sheet shows the loss: a real text of 40 letters misses three about 3 times in 1,000, and one of 60 under once in 20,000, while a writer that drops a byte drops its letter everywhere. These are facts of the language, not of an office, so no option changes them. On such a sheet a decoded label is marked when its stored text holds a space: the writer writes a space for each letter it cannot convert, at the ends of a label too (the space is the loss the sheet rule sees), so a label stored with no space lost none and reads whole. A space between two words cannot be told from a lost letter, so a label with one stays marked. A marked label keeps its text in `labels`. Text that is not DOS Hebrew reads a C1 control as Windows-1252.
3. Hebrew on Latin keys (F4). Whether the sheet uses such a font at all is decided once, from its longer labels: Latin words rarely survive the mapping, because the keys i, l and o give letters that only end a word. A label is decoded only if the result reads as Hebrew. So `l=15.90` and `office@example.com` stay as they are on the same sheet.
4. Latin text fed to a right-to-left font, when its brackets give it away.

`labels --each --full` adds the stored text wherever decoding changed it.

On a sheet with stroke-font labels, font text is hidden by default and counted in the header, because there it is the background plan (F6).

Font text uses usable `ToUnicode` entries first and falls back to the font’s encoding for missing or unusable entries: a glyph name in `Differences` read by the Adobe Glyph List (`uniXXXX`, `uXXXX`, the WinAnsi names, the Hebrew letter names and `afii57664`-`afii57690`), then the base encoding, then the embedded TrueType program (`FontFile2`). Some Type 1 fonts name their glyphs after the original byte values. The reader uses those values with Windows-1255 when the glyph set indicates Hebrew. It skips a font label if any of its glyphs remain undecodable, never guessing a letter. `labels` reports the omission in the selected page’s `text_status`, and `summary` counts the labels left out in `not_read`.

The font's own word for a glyph checks the `ToUnicode` map: for a composite font with an `Identity-H` or `Identity-V` CMap and a `CIDFontType2` program, the glyph a code draws (through `CIDToGIDMap`) and the characters the program's Unicode `cmap` subtables (3,1), (3,10) or (0,x) and its `post` glyph names give it; for a simple TrueType font, the glyph its symbol (3,0) or Macintosh (1,0) map gives the code; for a simple font, a standard glyph name in `Differences`. Where the map and the font name different letters or digits of the same script (after compatibility forms and marks are set aside), the map is wrong and the drawn glyph is read, for a standard glyph name and for a program embedded whole: some PDF writers emit composite fonts whose map swaps letters, and a whole font's `cmap` is its maker's. A subset (a `BaseFont` with a six-capital-letter tag) may have been cut and renumbered with its old `cmap` left in, which points its letters at whatever glyphs now sit at those numbers; a same-script disagreement there cannot be told from a wrong map, so it does not overrule the map but marks every label from the font unreliable, as a map that contradicts its encoding recovery is. A disagreement across scripts, or over anything but a lone letter or digit (a ligature, a mark, a symbol), leaves the map as it is. A program past its tables' bounds, or a glyph past `maxp`'s count, names nothing.

Runs on one baseline whose gap is at most 0.3 em are joined, in the order they sit on the sheet, before right-to-left text is put into reading order. A word split across runs, such as a Hebrew abbreviation whose quote mark is its own run, stays one label.

When `ToUnicode` and that encoding recovery name different Hebrew letters, the font’s map failed the check. Every label from the font is marked unreliable. `labels --each --full` shows `stored` as `unreliable`. `tags` and `legend` do not name a series from those labels. `text_status` asks for a PDF re-exported with selectable text.

A stroke-font label marked for lost letters (F5) is treated the same way. `text_status` says stroke-font text lost letters and points to `render`. `summary` names no symbol kind from a marked caption, and its `legend` check says why no legend line was found. `labels --count` counts no marked label and says how many it passed over in `not_counted`. `legend` lists, in `unread`, the layer and place of each row it would have read had the marked captions been trusted, never their text. A legend in two languages writes each row twice, one line under the other, and a marked caption's other line may still read whole. That line names the row when the pattern is plain: it reads whole, has no sample level with it, has three letters or more and is no note; it lies within two text heights of the caption, centre to centre, over at least half the narrower of the two, with no other row's caption between; every marked caption of the column of samples has one on the same side at one offset (within a quarter); and more of the column's rows, counting captions that read whole, show a line at that offset on that side than on the other, two at least. In rows spaced evenly a line under one row is also over the next, and only the first or last row tells the sides apart; the nearest line alone would name a row from the next row's line. A tie leaves the rows in `unread`. The row keeps its caption's place, its box takes in the line, and `legend` lists such rows in `named_by_line`, which `summary`'s legend check repeats. `legend --level-captions` turns this off.

### 7.3 Scale

1. The ratio is a `1:N` the sheet states. A caption that names a graphic bar (`VISUAL SCALE`, `GRAPHIC SCALE`, or the word bar) is the template's bar, not the view, and its ratio is never taken. A bare ratio printed beside that caption is the bar's too. When the bar caption is the only ratio, the scale is unknown and the message names it. When the title block gives the scale as indicated (`As indicated`, `As shown`, `כמצוין`), the message and `summary`'s `scale` check say to run `overlap` with a detail of the same floor. A scale caption outranks a bare ratio on a detail. When more than one scale caption disagrees, the one nearest the largest view is used and the others are reported (`conflict`), except that a caption naming a detail or section view (detail, section, enlarged, typical; פרט, חתך, הגדלה) ranks below every caption that names none, however near it sits: a detail is drawn larger, often beside the plan. `summary` then reads such views at their own ratio: a view whose caption names a detail or section is left out of its lengths, symbol counts and floor area, and a view whose caption states another ratio and names neither is a second plan whose lengths are added. A ratio names a detail or section when its own text does, or when a title directly above it in the same caption block does: overlapping it across, at most two of its line heights above, so `SECTION A` over a separate ` 1 : 25` is a section at 1:25, with a subtitle line between them or not. Mentions of one ratio add their weight, except a detail's: two sections at 1:25 do not outvote one plan at 1:50. A caption claims a view when the caption and the view are each other's nearest and the view is neither the largest view nor the one nearest a caption of the sheet's ratio. A view's box may cross another view's by a strip, at most a tenth of either box, as a section drawn beside the plan often reaches into the plan's box without any of its ink. With `--scale`, the views are still told apart: the given ratio is the plan's, and a detail is not folded back into it. Any other ratio left unmatched keeps the warning and the provisional total. Captions equally near that view still prefer the wording, else the most frequent. With no scale caption, the same rule applies to the bare ratios.
2. A scale bar has two equal parallel edges whose length is a round number of metres at the nominal ratio, within 5%, with ink in alternating cells between them (F10). A ruled table does not pass. A bundle of pipes or a hatch between two long lines does not pass either, unless a label at one end is `0` or carries a metric unit: otherwise the cells must hold no line that runs along the bar, or across it on a slant, for longer than 1.8 cell widths. When the terminal label is readable with explicit metric units, it supplies the bar distance. The measured edge length and bar distance give the candidate factor. The factor refines the nominal one within 2%, or when a separate dimension confirms it within 1%. That dimension may be a bare number: two decimal places are metres, and a whole number is tried as centimetres and as millimetres. The marks at its ends may stand square to the line, between 30 and 60 degrees, or be arrowheads. `scale` prints the bar evidence and the reason for the chosen factor.
3. Without a bar the plot is taken as true to scale, and `scale` says so. `summary`'s `scale` check then asks for one written dimension when a label reads as a written length: feet and inches, a number with a unit of length or area (metric, or Hebrew units), or a label that is only numbers of two digits or more or with decimals, once any ratio or slope it states is taken out. When none does, every label was read and pictures cover under a twentieth of the sheet, it passes and says the lengths rest on the stated ratio, rather than ask for a check the sheet cannot give. `--scale 1:N` takes a ratio as given where a label only looks like a length.
4. `--scale` replaces the ratio; `--pt-per-m` replaces everything.
6. A scale bar stands alone. A paving hatch in one plan has rows of alternating cells and matched a 2 m bar at 102.4% of the scale, which would have made every length on the sheet 2.4% short. A candidate whose band has ink of the same weight on both sides is a field, not a bar; of equal candidates, the one with the least ink beside it is taken.
5. With no ratio at all, measuring fails with `scale_unknown`. The tool does not guess. A graphic-bar caption alone is this case, and the message names the bar.

### 7.4 Runs

Segments on the chosen layers are joined when their ends are within `--gap` (8 mm on paper), their directions differ by under 4 degrees, and the shorter lies within 0.8 points of the longer's line. A run is measured end to end, so gaps and overlaps are not counted twice. Segments under 0.3 points are dots and are dropped: a dot at a corner would join two runs into one and lose the shorter. Exact repeats are dropped. Runs under `--min` (6 mm on paper) are left out: they are arrowheads and parts of symbols. A pipe drawn as a filled band is the exception. A short band run is a stub of pipe, such as the length from a wall to a riser, and on a system of small pipes the stubs add up. So `runs` and `measure` keep a band run under `--min` when its own band's width is a standard pipe size at the sheet's scale and it is at least 3 times as long as it is wide. The thin arms of a fitting drawn in the pipe's colour are no pipe size, and a piece of its body is shorter than that. `settings` counts the stubs kept.

A line with a lettered linetype is broken wider for each letter than for a dash: 11.6 mm on a real hydrant line, against the 8 mm gap. Raising the gap for every line would join pipes that only pass near each other. So a break is joined up to twice the gap only when a label of one to three Latin letters sits in it, on the line, and the two pieces are on one line.

**Lettering plotted as strokes.** One office plots a linetype's letters as strokes on the pipe's own layer. Their bars, a point or two off the pipe, join into sparse lines beside it: sprinkler pipe read 646 m against a person's 252 m. A run that lies within 5 points of a longer run of the same layer, along 70% of its length and in its direction, is left out when it carries under half as much ink and the other carries a fifth more. The side lines of a pipe drawn with three lines are solid and stay. `settings` says how many were left out. On that sheet: 194 runs, 1,267 m.

**Two edges, one pipe.** A pipe drawn as its two edges, with no centre line, would be measured twice. After the lettering is left out, a pair of parallel runs on the same colour at most 8 points apart, overlapping along 80% of the longer one, becomes the centre line between them. A run with two such neighbours is left alone, so a centre line with two side lines, and a hatch, stay as drawn. At a corner or a tee, the edges of one pipe stop at the near edge of the other, half its width short of its centre line, so the centre line is carried on to the other's: when the other centre line crosses its line at most half the other's width (and 0.75 points) past its end, at 30 degrees or more. A pipe that stops further short, or runs past the other, stays as drawn. `settings` reports `edge pairs: N joined`. `summary` states it as the check `two edges, one pipe`: it passes for a system whose legend sample is drawn as two edges too, and asks for a look at any other, which may be two pipes side by side.

**Hatch.** A tank, a pit or a wall is often hatched in the colour of the pipe beside it, and its strokes join into many short runs. After the edge pairs, two stroke runs of one colour are neighbours when their directions differ by at most 3 degrees, their middles lie at least 1 and at most 15 points (5.3 mm on paper) apart across that direction (pieces of one line drawn over each other are no hatch), and at most half their summed lengths apart along it. Neighbours join into fields, and a field of 8 or more runs is hatch, left out of every length `runs`, `measure`, `summary` and `overlap` give. A run a size label sits on (within 1.5 mm on paper) and a centre line of two edges join a field but are never left out; a band pipe takes no part. Two pipes side by side in a trench are 2 runs. A bundle of pipes, such as the risers to flats drawn side by side along a shaft at 1:100, can be 8 or more runs under 5 mm apart, but its pipes turn corners together: a field where a tenth or more of the runs end at a bend (another run's end within 2 points, at 60 degrees or more) is a bundle and stays. A hatch stroke ends free; on the sheets this was tried on, no hatch field had a single bend and every bundle had a quarter or more. `settings` counts the fields, `measure` lists them by group and colour under `hatch` (`hatch_fields` in `--save`), and `summary` adds the check `hatch`, `look`, for each legend system that lost a field, with the place of the first.

**Gaps per group.** One office's water dashes are 8.5 mm apart, over the 8 mm gap, so water read 35 to 55% short; another's letter strokes join at 8 mm. One gap does not fit every line. `measure` builds each group again at 1.5 times the gap, and names a group whose runs grow by a fifth and by a metre or more. `--group-gap NAME=MM` sets that group's gap alone.

Not measured: curved pipe, and the part of a line that ends inside a gap of its own dash pattern (under one gap per run).

### 7.5 Sizes

A size label is one that states `Ø110`, `3"` or `DN100`. A **run label** also carries a slope (`Ø160-1%`), a system prefix (`F-Ø3"`) or a system code after the size (`4" CW`, `Ø150 SD`). A code after the size ends the label, or is followed by a comma, a bracket or a slope (`6" RW (1/8" / 12")`); a word followed by more words starts a note (`Ø75 THROUGH WALL`) and names no system, so that label stays a size with no code. A size written alone belongs to a riser tag and is used for runs only with `--plain`, or by `summary` when it lies on exactly one run (see below).

**How sizes are written.** Offices write one size several ways, and each is read as one size:
- Inch: `1 1/4"`, `1-1/4"` and `1¼"` are all `1 1/4"`. A number right after a letter is part of a code: `W1-3/4"` is `3/4"` of `W`.
- A feet-and-inches dimension, such as `24'-0"` or `3' 6 1/2"`, is a length and never a pipe size; nor is `0"`, nor a width by a height in mm such as `600mm W x 900mm H`, which sizes an opening or a duct (see rectangular ducts below). An inch fraction is less than one; a label such as `6/4"` states no size the grammar can read, and is left out rather than guessed. Before, `24'-0"` was read as a `0"` pipe and `1-1/4"` as `1/4"`.
- Metric: `⌀`, `∅` and `ø` are read as `Ø`. `Ø110mm`, `110mmØ` and `110 mm` are `Ø110`, the number as written. A figure in mm with no sign counts only at the start of a label or after a code (`SW-100mm`), with two or three digits: `drawn to scale, 200 mm` is a note, and `1200 mm` a dimension. `DN 100` is `DN100`.
- **Status words.** A label may start with a word that says what is done to the pipe, not which system it is: `EX-1" CW` is cold water, existing. The default words, `EX`, `EXIST`, `E`, `NEW`, `RELOC` and `R`, are the abbreviations common on US and Australian sheets. When a status word comes before the size and a code after it, the code after it is the system; with no code after the size, the first word stays the code, as before. In `measure` and `summary`, a word that names a group, such as a group called `EX` for exhaust, is that group's code and no status word.

Each label gives its size to one run, the one it fits best among all groups in the command:
- **In a break.** The line meets the text, and has no ink there: the line was broken for the label.
- **Beside.** The line passes through the outer half of the label's box or within `--reach` (1.5 mm on paper) of it, and the label reads along the run (F11).
- **Refused.** A line with ink through the middle of the text is another pipe.

A run takes the size most of its labels state. A run with none takes the size of the sized runs of its own group that it touches, when they agree; crossing is not touching. A band pipe takes no size, from a label or a neighbour, when the band is more than twice as wide as that size's pipe, or under 45% as wide; one half of a pipe drawn in two halves still fits. The rest is `unsized` (F12). `labelled_m` shows how much of a size was labelled directly.

Measure every system in one command. Labels then go to the right system's run and not to a neighbour's. `measure` prints how many size labels found a run.

**Rectangular ducts.** Ducts are sized by a width and a height, `500x250`. On a plan the same two numbers size openings, ceiling tiles, rooms, plant and cables, so reading them everywhere would put false sizes on pipes. They count only in a system that is a duct by its name or its layers' (`src/drawing/ducts.ts`); every other sheet reads as before, word for word. Three rules differ from a pipe's, because a duct steps down at each branch and is often one straight line through several sizes:
- It takes the size written on it alone, never a touching run's.
- A label may stand off by its own text height, as a duct is drawn wide or thick. An explicit `--reach` sets the distance instead.
- A run with different sizes is cut where its drawn lines meet, or in the middle of a break, between the two labels. A stretch that lies between two such places may be either size and stays unsized; so does a run that is one line.

A bare size names no system. So one size on one run of a duct that `--system` names by colour raises no question about whose duct it is, as a pipe's coded label does.

**F12 and slope labels.** Pressure labels retain the 3 pt connection limit. A written slope also follows a bend whose break continues a leg within 30 degrees, bounded by the group's dash and joining gap. Resolve end connections before a branch at the middle of a run. Stop at a chamber, an incompatible band or conflicting evidence. Preserve the slope label with basis `along` beyond a break and total these metres separately.

**Own size evidence.** Compare all finite fits before filtering votes, excluding sizes claimed by tags. If every fit contradicts a connection, accept a single clearly better written size for this run alone or leave it open. A plain size contradicting a run label must fit another run better for the run label to stand. Report other best-fit disagreements without moving labels.

For comparisons across families, inch rows use the existing steel DN series. The default outside diameters 16, 20, 25, 32, 40, 50, 63, 75, 90, 110, 125, 160, 200, 250, 315 and 400 mm correspond to DN 10, 15, 20, 25, 32, 40, 50, 65, 80, 100, 100, 150, 200, 250, 300 and 400. See the [technical manual](https://studylib.net/doc/18559545/-pdf---4-5-mb-) and [joint tables, pages 70 and 75](https://www.gfps.com/content/dam/gfps/de/brochures-and-flyers/gfps-de-brochure-mechanical-jointing-de.pdf#page=70). These are mating conventions. Two different outside diameters remain distinct. Some schedules use DN125 for Ø125. Add such pairs with `--size-same`.

**System codes.** A prefix is the system's code: `F`, `CW1`, `C.W.2`, `H.F.`, reduced to its letters. Pipes of two systems often run side by side, and a label beside one is also near the other. When a group is named by a code that the sheet's labels carry, a label with that code sizes only that group, and that group takes no label with another code. A label with no code, such as `Ø160-1%`, goes to the run it fits best, as before. A label written in a break of a line is that line's whatever the groups are called: the break is stronger evidence than a name. In a live run a worker named the legend's water colour `W`, and the label `W-3"` sat in a break of a line of another colour; the code rule alone left that line unsized.

**Evidence.** `measure` prints `sized_by`: for each group and size, the label text that sized it and how many metres. The saved runs carry the label too. A wrong pairing is then visible instead of hidden in a total.

**Coded groups.** A group named by a code takes only labels of that code, and sizes written alone. A slope label such as `Ø160-1%` names a gravity pipe; on real sheets they cross water and fire lines in dash gaps, which look like a break left for the label. A code is the letters before the first digit: `OD7A` is `OD`, a branch of one system.

**Reach.** One office writes its sizes 2 to 3 mm above the pipe, over a slope arrow: 44 of 233 labels were within the default 1.5 mm. `measure` counts how many more a reach twice as wide would place and says so; the default stays, since a wider reach pairs more labels with the wrong pipe where offices write them close.

**Sizes written alone.** A size written alone belongs to a riser tag, except where an office writes pipe sizes that way. `--plain` adds sizes written alone, a size and nothing else, that no tag claims. On one floor sheet it sized 86 of 98 m of grey water.

`summary` adds a size written alone, that no tag claims, when it lies within reach of exactly one measured run: it can be no other pipe's. Such a run's basis is `plain`, and `size_labels` says how many sized a run that way. It sizes that run alone: a neighbouring run never takes its size, so one stray size cannot spread along every pipe that touches it. On a pipe drawn as a filled band, a size no tag claims was always that band's label, and its basis stays `label`. Beside two runs or more, the size may be either's, or a fixture's, and it is left out rather than guessed. Offices that write sizes alone along their pipes, as many US and Australian offices do, are then sized by `summary` without `--plain`. `measure` does not do this by itself: run it without `--plain` to see a sheet's runs without these sizes, or with `--plain` to take every size written alone.

**Labels apart.** On real sheets many coded labels are not beside their pipe: they sit 5 to 28 mm away, on a leader or in a stack beside a bundle of pipes. Which pipe each one means cannot be read from position alone, so they size nothing. `measure` lists them as `labels_apart` for the group of their code: the size the sheet states for that system, for a person to confirm.

### 7.6 Tags, symbols, legend, picture, area

**Framed linear items.** Before grouping runs, follow four connected sides on one selector. Test cap length against the distance between the parallel sides and measure between the cap centres in the frame's direction. Keep inner bars and crossing hatch with the outline. Match narrow key samples separately from point symbols. An aligned block of code and caption rows can name a kind via a nearby code or its leader. Conflicting names leave the kind open. Count every capped piece separately, including adjacent pieces within the line joining gap.

- **`tags`** pairs a short identifier with a size written within about a text line above or below it (F14), and counts by series and size. It reads stroke-font and font text together, since a size may be in either, and the saved file holds every tag's place. It does not name a series from a label whose font map is unreliable.
- **`symbols`** groups strokes and fills of one layer that are within `--join` (1.5 mm on paper) of each other, leaves out pieces over `--max-piece` (30 mm), and counts groups of the same shape, size and number of parts. The shape names the outline (a circle, square, rectangle or triangle) and a mark inside it (a cross, hatching, a bar, a dot or a fill). A turn keeps the same shape, and the size is the smallest box round the symbol at any turn. A group over `--max-symbol` (20 mm) is symbols joined by a line in their own style, such as heads on a pipe's outline: it is split by leaving out the straight pieces of lines longer than twice `--join`, and the rest is grouped again. Kinds whose parts differ by at most 5% are one kind. A filled disc takes only what lies on it, and `joined` counts the groups that look like the most frequent kind with a fitting beside it, without adding them. Layers are grouped one at a time, and the saved file holds every symbol's place and shape. It does not know what a symbol means; `render` shows one. `--by style` lists every line style in one call, each row named as `--layer` takes that style, so a count does not depend on already knowing which style a kind is drawn in. `--region` limits the count to a box. `--kinds-out` also writes one picture: the box `--key` names, with its captions, then a tile of one place of each of up to 12 kinds, captioned with its row, count, shape, size and style, so the kinds are named from one look.
- **`legend`** pairs each caption with a short horizontal line on its row (F13), or with a filled swatch where pipes are drawn as filled bands. Rows are read both across and down the sheet, as when `/Rotate` turns the drawing or a plan is drawn turned beside an upright legend, and the boxes are given in the page's own coordinates. The direction most captions read is kept unless the other finds a clearly fuller legend: at least four kinds of sample, and twice as many. A legend is one block, so its own rows can outweigh the plan's labels. Two filled swatches of different colours are enough; a line sample still needs a third row. A caption whose font map is unreliable is not a row. The column is found to a point or so, as a plotter rounds sample lines, and the legend runs on row by row while rows are close. A caption that lines up with the others belongs even when its sample is indented, and when its sample is several pieces that together cover the column: a line between end dashes, or a centre line between two side lines. The colour is the piece through the middle. A caption ending in a Latin code in brackets, such as (O), keeps the code in Latin. Beside a swatch, a code of two letters names the system too. Layers that hold mostly lettering are left out. Without `--region` it takes the column of samples drawn in the most different layers, which a table of notes is not. The samples of a legend start together and are one length; a line of the background that crosses a caption's row is neither, and is left out. A column whose rows are mostly filled swatches admits only swatches: a short plan line of the swatch's length beside a caption, such as a parking mark, is no row, and no line is read through a swatch column's rows. Each caption keeps one sample, the one that fits the column best by where it starts and then by its length; a sample drawn over the same span, such as a filled band and its outline, is the same sample and stays. What is left must still pass the column's test: two kinds of sample, and two rows of swatches or three of lines. A row whose sample is not in the column joins only when the sample starts inside the rows kept so far, widened by one sample length, so a plan label beside the legend does not widen its box. A caption reads the sample nearest it on its row: a label with another label between it and the sample, such as a plan note beyond a code, is no caption unless it lines up with other rows' captions. A caption written 10 or more times elsewhere on the sheet that names no system by word or code is a plan note, not a row. Some exports of a sheet that keeps no layers draw each legend sample as a small picture of a pipe. A picture 4 to 60 mm long on paper, at most 15 mm across and at least twice as long, is read when the sheet is read for its one colour: the commonest pixel in colour, when most coloured pixels are shades of it. A JPEG is drawn with the `render` rasterizer to read it, all of a sheet's in one drawing, within the deadline. The colour is kept in the sheet cache, and `legend` takes the picture as a filled swatch in the sheet's ink nearest it (within 24 per channel), on the layer that holds most of that ink. A swatch column also takes pictures of a second length centred on the same line. On a sheet that keeps no layers, walls, furniture, grids and text share the greys and black, so a grey or black line is no sample, and a legend sits apart from the plan: inside the box round a column's rows, other line work than its samples and its captions' lettering may come to at most 0.06 points per square point. A denser column is passed over for the next, unless at least half its captions name what a system carries, as a legend drawn over the plan does. Labels wholly off the page are not read at all: `info` counts them under `notes` as `N labels off the page`. A page box cut smaller than its drawing is the exception: when a tenth or more of the line work lies off the page, its lines are read there, and so are its labels. It prints the box round the captions and samples, which a takeoff passes to `--exclude`. Over the whole sheet, rows that read as a legend's may be other things: a note's leader, a ceiling grid, tags beside duct lines, or furniture names from the architect's file. Four tests pass such rows over, each a default with its reason. A sample on a layer of a referenced file (a name with `|`) is the background's, not the drawing's own. A sample line with other ink of its layer within 1 mm on paper of either end is part of the plan: a plotter joins line work exactly, and a legend leaves its sample free. A numbered note (`1.`, `B)`, `א.`) and a caption of more than 12 words are notes, since a legend's captions are names. A line of a paragraph (three or more lines of one height one under the next at a line's pitch, lined up on an edge, at most one with a sample, more than three words a line) is a note too. When no row passes, the rows passed over are reported as a legend not confirmed, scored 0, with the tests they fail, so their ink shows as unassigned rather than vanishing. Then the legend is scored: each row (lines of one style on one line or one under the next are one row) gets 1 when its caption names a system by word or code and its style is drawn on the plan outside the box, 0.75 when it names one the plan does not draw, 0.5 when it names none but its style is its own and on the plan, and 0 otherwise. A row that holds a tag is no key, however its style falls: a caption that writes a flow, a number with a unit of flow (`1300 CFM`, `450 L/S`, `2000 m3/h`, `CMH`, `GPM`), or a duct's size, two whole numbers of two to four digits joined by an x (`35X30`, `600x300`, `12"x10"`), unless it also names a system by word. A legend names each system once for the whole sheet; a flow or a duct size belongs to one piece of the plan and is written beside that piece, often with the code of the box it serves (`VMAL-100`). So a tag row names a system only by a word, never by a code, and earns nothing for a style of its own; the doubts count it (`3 of 3 rows are tags, a flow or a duct size, not a system`). A pipe's single size (`Ø110`, `2"`) is no tag, as a legend may key its pipes by size. Without this, airflow tags beside the strokes of a flexible duct came to exactly the line: one tag's box code named its row (1), another tag had its own style on the plan (0.5), and a duct size shared the first style (0): 1.5 over 3 rows. On the sheets this was tried on, no legend row held a flow or a duct size. A legend under 0.5 is not confirmed: `legend` says so with the doubts, and `summary` lists its rows as candidates and makes no system from them, rather than guess. `summary --legend <box>` reads the rows the caller points at, as `--region` does; a box the caller gives is not tested or scored, so it is the override for every test and score above, the tag rule too. When a sample's layer is drawn in more than one colour, the measure hint names the sample's colour, as `LAYER@#rrggbb`. `measure` then prints `colours` for a group that was not limited to one colour: the metres of each, and the colour the legend names.
- **`render`** writes SVG: chosen layers in their colours, with labels and a coordinate grid if asked. Text from the file is escaped. An agent turns it into an image (`resvg` in Comis) and looks.
- **`area`** draws the walls (`--layer`, or the solid style that closes the largest outline along drawn lines) into a grid of cells about half a point wide. The grid is turned so most of the line length runs along it. A door or window is a gap in a wall. Each straight piece goes on past its end, in its own direction, until it meets a drawn line within `--opening` (3 m on the ground). Two such pieces that meet nothing still close a gap where they cross, as at a glazed corner. A piece goes on only from a free end, or from a corner where it turns onto a piece at most 1 m long, such as a wall's end at a door. A face that turns onto a long line is a corner of the building. A piece that ends on a line running both ways goes on only across that wall, at most 1 m, and not when it has just crossed another line on its way out. Slits under 0.2 m are sealed. The outside is what reaches from the edge of the grid. The rest is floor, without lines that stick out of it. The area is counted in cells, with half of each edge cell, so it is measured to the middle of the outer lines. Rooms are the spaces inside the floor, each grown back to its own lines. A void is the space round a mark the sheet gives: a void, shaft or courtyard label, a cross corner to corner, or `--void`. Where a void's label states an area 10% away from its space, the label is used. A space that also holds a room's stated area is that room's: a void word written in it (a lift or riser marked in a room whose own lines do not close the shaft) is not closed by the lines, and is taken from the area its label states or not at all; a `--void` point is the caller's and is always taken. A space that meets the outside across a single line along a quarter of its edge, and is at least 1 m wide, is a stair or yard drawn against the building, and is left out, unless such spaces are a quarter of the floor. A notch is a part of the convex hull outside the floor, wider than half an opening, and open along at most 38% of its edge. Area labels are read with their unit (`m²`, `m2`, `sqm`, `מ"ר`). A room whose measured area is within 3% or 0.2 m² of its label matches it. When most rooms measure one factor off their labels, the scale is off by its square root, and the warning says so. A filled wall band about 90 mm to 800 mm thick is a wall as well as a stroked line: the room is measured to the band's edges, and the thickness is reported. A thin coloured band stays the pipe it already is, unless that width is a wall, in which case the room still follows the edges rather than the centre line.
- **Main view (`summary`, `bill`).** A key plan, a level list or a logo is drawn in the title strip or the margin, often in the pipes' colours, and its lines measure as pipe of no floor. Every run is still measured and stays in every total; `summary` says which metres lie outside the main view, so the caller decides. The main view is read from the sheet's own lines, the same way for any office: the frame, and a title strip that a line across the whole frame sets apart.
  - A line is drawn across the sheet when its solid, square pieces on one coordinate (within 1 pt, joined across gaps up to 3 mm on paper) run at least 80% of the sheet's width or height (`FRAME_SPAN`). A frame's edge or a strip's divider runs the whole sheet; a wall or a pipe rarely runs so far. A dashed line is a grid line or a hidden edge, and a band is a pipe, so neither counts.
  - Such a line bounds the view only within 30% of the sheet from an edge (`STRIP_SHARE`): a title strip is narrow, and a line farther in is the plan's. It must meet, at both ends, another such line across it or the sheet's edge, within 3 mm or past it by at most 15 mm: a frame's edge and a strip's divider run frame to frame, while a riser or a table's rule that runs nearly as far stops short. And no measured run may cross it by more than 3 mm on each side: that is the plan's extent, and a line through it, such as a grid line drawn solid from frame to frame, is the plan's. On each side the innermost line left bounds the view, so a strip ruled in columns gives its inner edge. A side with no such line keeps the sheet's edge.
  - The view is the box between those lines. It is no view when no side has a line, or when it would leave less than half the sheet either way. Nor is it when more than half the measured pipe would lie outside it (`OUTSIDE_SHARE`): the main view holds the plan, so lines that leave most of the pipe out are not the frame.
  - A run is outside when its middle lies outside the view. The outside is cut into parts from the sheet's edge to the view: the left and right parts the sheet's height, the top and bottom the view's width. A part holding 1 m or more of measured runs (the least a colour needs to be a system) is listed with its box, its metres and each colour's metres, assigned or not, in the headline, the `outside_view` line, a `main view` check (`look`) and the save (`main_view`, `outside_view`, `outside_note`). The line ends `A key plan or title area? Exclude it with --exclude <box>, or confirm it is drawing with --main-view <box>`, the second box being the view widened to take in every part listed. Excluding a part leaves out all of it; giving the widened view keeps its pipe, as drawing, and stops the listing. `bill` repeats the line on `Coverage` (`outside_main_view`) and in a `main view` check for each sheet whose summary still lists it.
  - `summary --main-view <box>` gives the view instead of reading it. That is the override for each default above, and for a sheet the rule does not read. A title block drawn as a box in one corner, with no line across the sheet, sets no strip apart; its key plan is inside the view and not listed. On a sheet with no frame nothing is listed, and the save says `main_view: null`.

### 7.7 Errors and limits

| Code | When |
| --- | --- |
| `usage` | A bad flag, value or argument (exit 2) |
| `not_found`, `not_pdf` | No such file; not a PDF |
| `encrypted`, `damaged`, `unsupported` | Cannot be read as it is; the message gives a `qpdf` command |
| `too_large`, `timed_out` | Over the bounds of §7.1, or past `COMIS_DEADLINE`. The deadline is the shell call's, so `timed_out` says to run each sheet's command in its own call, in the foreground, not to ask for more time |
| `no_page`, `unknown_layer` | With the page count, or the layers that contain the text |
| `scale_unknown` | No ratio on the sheet and none given |
| `exists` | `render --out` would replace a file |
| `output_too_large` | `--full` over 262,144 bytes; use `--save` |
| `internal_error` | A bug |

An error never echoes a path, a flag or a value it was given.

### 7.8 Text safety

Layer names and labels are written by people outside. Invisible and control characters, including bidirectional overrides, are printed as `\uXXXX` escapes; unpaired surrogates become U+FFFD. Hebrew and other ordinary text is kept. The output always decodes as one TOON document, whatever the file holds.

## 8. Skill

The Comis skill `drawing-takeoff` ships in the apps pack with the tool. It teaches:
1. `info` each sheet. Stop and tell the owner if a sheet is a scan or a print whose drawing is a picture, or keeps no layers or labels.
2. `legend`, then `layers`, to map layers to systems. Look (`render`) before trusting a colour.
3. One `measure` per sheet with every system as a group, excluding the legend and title block, saved as JSON.
4. `tags` and `symbols` for what is counted, not measured.
5. `area` for a floor area: gross, net, and what it left out, checked against its picture. Never refuse an area.
6. Build the workbook from the saved JSON with the workbench's spreadsheet library: one row per system and size, a source column, and a sheet of assumptions and gaps.
7. Say what the drawing does not show: vertical lengths, fittings, sprinkler heads.
8. If Priority is connected, match rows to parts with `priority-axi find` and offer a draft order, which waits for the owner's card.

What the skill must never do: guess a size, fill a gap with a typical value, or present the draft as checked.

## 9. Packaging

- npm package `drawing-axi`, MIT, Node 22.18 or later, one runtime dependency (`@toon-format/toon`, pinned).
- Published by GitHub Actions from a `v*` tag with signed provenance naming `comisai/drawing-axi`.
- The package ships `dist/`, `README.md`, `LICENSE` and `NOTICE`. `scripts/check-package.mjs` checks that.

## 10. Changes needed in Comis

| ID | Change | Risk |
| --- | --- | --- |
| C1 | Record `drawing-axi` and its source in `scripts/axi-publishers.json`, with its attestations fixture | Low |
| C2 | Apps pack: pin the package in the pack's lock, add the `bin/drawing-axi` wrapper, the doctor's version check, NOTICE and README lines, and the build inventory | High (`images/packs`) |
| C3 | Skill `drawing-takeoff` for main and reader workbenches, with no service requirement | Low |
| C4 | Release-age exception for the first version, expiring after seven days | Low |
| C5 | Docs: `docs/drawings.md`, the dependency note, the packs line of the design, and a decision record | Low |
| C6 | Proofs: the pack build and doctor tests, a skill test, and a live scenario in which a real model produces a takeoff from a made-up sheet | Medium |

No Gate change is needed: the tool uses no network and holds no secret. The drawing reaches the workbench the way any attachment does.

## 11. Testing and qualification

| Tier | What | Where |
| --- | --- | --- |
| Unit | The reader (objects, filters, six file shapes, refusals), label decoding, scale, runs, sizes, tags, symbols, legend, picture | `test/unit`, CI |
| Contract | Every command as a separate process against the sample sheet, with exact answers; every error | `test/contract`, CI, on source and on the built package |
| AXI | The ten principles, and that an error never echoes input | `test/axi`, CI, on source and on the built package |
| Live | L1 to L9 on real drawings against a person's takeoff | `test/live`, a maintainer's machine, before each release |
| Comis | C6 | The Comis repository |

**The sample sheet** (`test/fixtures/sample.ts`) is drawn by the tests: layers, dashed plotting, Hebrew stroke-font labels, a scale bar at 98% of 1:100, a legend, tags and symbols. Its lengths are chosen, so each test states the exact answer: sewer 43 m, of which 30 m is Ø160 (20 m by label and 10 m by a neighbour), 8 m is Ø200 and 5 m is unsized; a fire line that passes through a rain label and stays unsized; a water line broken for its own label.

**The live test** compares, per sheet: L1 opens in time; L2 scale found; L3 legend rows; L4 expected texts read; L5 each group within tolerance of the reference; L6 no size given to more pipe than the reference has; L7 every output bounded TOON; L8 the same bytes twice; L9 a well-formed picture.

## 12. Delivery phases

1. **0.1.0, done:** the reader, eleven commands, tests and the live gate.
2. **Release:** public repository, CI, npm with provenance.
3. **Comis:** C1 to C6.
4. **More offices:** qualify on drawings from at least two other design offices; fix what they show.
5. **Later, by demand:** measure dictionaries in PDFs that carry them; DXF input; curved runs; a length check against `l=` notes on the sheet; measuring coloured pipe inside lossless picture tiles, read against the sheet's legend swatches (F16).

## 13. Open questions and risks

| ID | Question or risk | Plan |
| --- | --- | --- |
| Q1 | Do other offices' PDFs keep layers and labels? | `info` reports it per sheet. Test at M8. Without layers the tool can still split by colour, and on a sheet in greys by line width and dash (F18); without labels sizes come from looking. |
| Q2 | A sheet printed to fit a smaller page is off its stated scale by far more than 5%, and the bar is then not used. | `scale` says "no scale bar found". The skill checks one known length before measuring. A length check against notes on the sheet is a later feature. |
| Q3 | One layer may hold two systems in two colours (F13). | `layers --split`, `LAYER@#colour`, and `render`. |
| Q4 | Vertical lengths are not on a plan. | Tags give counts per size; the skill asks for floor heights or sections. |
| Q5 | The label rule depends on box padding (F11) seen in one exporter. | `--reach` is a flag; the rule is tested on drawn sheets; live L6 watches it. |
| Q6 | The reader meets a PDF feature it does not know. | It fails closed with a `qpdf` command. Each such file becomes a fixture shape. |
| Q7 | A drawing's text tries to instruct the model. | Text safety (§7.8); the skill treats labels as data. |

## 14. References

- PDF 32000-1:2008 (ISO 32000): objects, cross-reference data, filters, content streams, optional content, annotations.
- [axi.md](https://axi.md): the ten principles.
- [TOON](https://github.com/toon-format/toon): the output format.
- `ituran-axi` and `priority-axi`: the AXI runtime this one follows.
- Comis design §2 (principles), §5.4 (the `comis` AXI), §5.7 (packs), and decision D3679 (AXIs in optional packs).
