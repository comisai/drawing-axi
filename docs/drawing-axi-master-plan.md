# drawing-axi: master plan

| | |
| --- | --- |
| Status | `drawing-axi` 0.3.25 is on npm with signed provenance. Version 0.3.26 is prepared for release. It is tested on 27 real sheets from three design offices: two offices' plots measure within 10% of people's bills at the default settings; the third office's prints are pictures, and the tool now says so. The Comis apps pack pins it, and a real model through the whole Comis stack drafted a real level's bill of quantities and answered nine Hebrew questions about the drawings. Next: the owner's own install (M9), and the work list in the implementation plan §7.3. |
| Date | 2026-11-20 |
| Design | `drawing-axi-design.md` |
| Implementation plan | `drawing-axi-implementation-plan.md` (tasks T1 to T30, test plan) |
| Live test | `test/live/drawing-live.mjs`; plans and reports stay outside the repository |

## 1. Goal

An owner sends their chief of staff a plumbing or fire-protection drawing and asks for a bill of quantities. A Comis worker reads the drawing with `drawing-axi` and returns a workbook whose every length comes from the file, with its source, and whose gaps are named. The owner checks a draft; they do not start from a blank sheet.

**Done means all six of these hold:**
1. `drawing-live` passes L1 to L9 on real drawings, with every measured system within 10% of a person's takeoff.
2. `drawing-axi` 0.1.0 is on npm with signed provenance.
3. The Comis decision record for shipping it in the apps pack is accepted.
4. The Comis proofs in design §10 (C6) pass, and `pnpm gate` is green on the branch.
5. A real model, asked in the owner's words, produces a takeoff from a made-up sheet whose lengths match the sheet's known answers.
6. The owner has asked their chief of staff for a bill of quantities from a real drawing, and the draft came through Comis.

## 2. Status board

Updated 2026-11-20.

| Area | Status | Evidence |
| --- | --- | --- |
| What CAD-plotted PDFs hold | **Done** | Design §2, F1 to F15, on eight sheets |
| PDF reader | **Done** | Six file shapes read alike; refusals tested |
| Sheet extraction | **Done** | Strokes, fills and comments equal the prototype's counts on real sheets |
| Label decoding | **Done** | A full Hebrew legend and title block read correctly; Latin labels unchanged |
| Scale | **Done** | The bar is found on all eight sheets: 98.7% of 1:100 |
| Runs and sizes | **Done** | 17 of 17 system lengths within 10% of a person's; no size given to fire, water or sprinkler pipe that carries none |
| Legend | **Done** | 12 pipe systems paired with layers on each of eight sheets, with no box given |
| Commands and AXI runtime | **Done** | 123 tests on source, 58 on the built package |
| Damaged and hostile files | **Done** | A fuzz run found one file that never finished; geometry far outside the sheet is now dropped. 4,000 damaged files each end in a known error or a read sheet |
| Skill dry run | **Done** | A worker with only the Comis skill, the tool and the sample sheet got every length right and ignored an instruction planted on the sheet; its notes led to nine fixes in the tool |
| Live gate | **Done on three offices** | Office 1, eight sheets: 61 pass, 0 fail, 11 blocked. Offices 1 and 2, three blind takeoffs of real levels: totals within 1–3% of people's bills; by system within 10% except fire (+16.5%). Office 3, eight sheets: prints whose drawing is pictures, reported as such |
| Repository and CI | **Done** | `comisai/drawing-axi` is public; `main` needs a pull request and green checks on Node 22 and 24; `v*` tags are admin-only; the `npm` environment deploys only from them |
| Release 0.1.0 on npm | **Done** | Published 2026-11-20 by `release.yml` from tag `v0.1.0`. The provenance names this repository, the tag and the workflow. `npm audit signatures` verifies it. The live gate on the installed package: 61 pass, 0 fail, 11 blocked |
| Real-sheet worker run | **Done** | A fresh worker with the released package and the Comis skill drafted a bill of quantities from a real level: 2,290 m in 15 groups, 37 rows, every gap listed. A first run led to ten fixes before the release; the second run's notes are the next version's work list (implementation plan §7.3) |
| Keyed live test in Comis | **Done** | Scenario `drawing-campaign` (comisai/comis#4518), `claude-sonnet-5-5`, record K4518. Run 1: every length right, but the chief of staff declared a Markdown output, so no workbook came back; its delegation guidance was fixed. Run 2: a workbook, five of six rows; a coded label written in a break of a line of another group was kept off that line; fixed in 0.1.1. Run 3: pass, in one minute and USD 0.17 |
| Keyed tests on real drawings | **Done** | Record K4525 (comisai/comis#4525): a real level's two sheets, nine Hebrew questions and a takeoff. Answers right on scale, fire-station count, gas, ceiling height (not on the plan), sprinkler heads (not drawn), the picture plan (refused, CAD plot asked for) and the comparison with the surveyor's workbook; the bill of quantities matched the person's within 3% on five of seven systems. Findings fixed in Comis: the per-call bound for long contexts, a workbook output, citing every file of a request, and handing drawing measures to a worker |
| Release 0.1.1 on npm | **Done** | A label written in a break of a line sizes that line whatever the groups are called; `labels_apart` has one row for each way a label is written. Comis pins 0.1.1 in comisai/comis#4518 |
| Comis pack and skill | **Done** | comisai/comis#4517, merged 2026-11-20: the pack entry pinned to the published checksum, the skill, the decision record, the recorded provenance and the tests. The static gate and the pack stages passed on x64 and arm64 |
| Other design offices | **Done** | Two more offices' drawings came with people's bills (A2). One plots like the first; its findings led to 0.1.2. The other sends prints through a PDF printer, which cannot be measured; the tool says so and asks for the CAD plot |
| Edge cases | **Done** | Every command on truncated, byte-flipped, empty, encrypted and renamed files, a joined two-sheet file, a right-to-left file name and a 200-character name: each ends in a known error in about 0.1 s, or works. The joined file lost its layers; fixed in 0.1.3 |
| Release 0.1.4 | **Released** | Recovers PDF labels with missing or unusable font text maps, including legacy Hebrew fonts. `labels` and its saved JSON report text the reader still cannot decode |
| Release 0.2.0 | **Released** | Splits and selects strokes by width and dash pattern, reports discrepancies between the scale bar and stated ratio, renders PNG previews directly, and adds the complete CLI help and output reference |
| Release 0.2.1 | **Released** | Caches parsed geometry by file hash and speeds up `layers --split` on sheets with dense hatching |
| Release 0.2.2 | **Released** | Reads the title block's scale over inch sizes and template bar captions, measures pipes drawn as filled bands, keeps a split Hebrew caption whole and flags a broken font map, tells symbol kinds of one size apart by their shape, measures a pipe's two edges once and rejects an unlabelled scale bar, and adds `edit`, which writes a new file only after reading it again |
| Release 0.2.3 | **Released** | Measures pipe colours the legend does not show as their own systems, sizes band pipes by their width and pairs size labels with those runs, reads a legend on a turned page, counts symbol kinds in every line style, and keeps a graphic-bar caption and a smaller section from setting the plan's scale |
| Release 0.2.4 | **Released** | Names an unlisted band colour by the system its own labels name, counts heads on a pipe's outline and filled riser discs as their own kinds, keeps a two-line pipe a pair when it is restyled, cut or redrawn, and limits a resize or a delete to the part of a pipe inside a marked area |
| Release 0.2.5 | **Released** | Says which named system an unnamed band colour runs beside, and for what share of its length, so a takeoff can suggest a system for a colour no label names |
| Release 0.2.6 | **Released** | Adds floor area from the walls' outline with voids taken off, nets the pipe a detail sheet and the general sheet both draw, names heads by shape and chambers by depth label, leaves level tags out of symbol counts, reports an edit per region without a picture, and keeps arc bends when a pipe is widened or redrawn |
| Release 0.2.7 | **Released** | Keeps short stubs of band pipe that are a standard size, measures rooms closed by filled wall bands to the band edges, and copies a flow arrow onto a new pipe run |
| Release 0.2.8 | **Released** | Replaces a double-line pipe in one operation where the new line crosses the old run, counts a symbol with an attached piece in its kind and lists odd sizes as candidates, reports sizes and labels of unlisted fill colours, and draws a page's pictures at a chosen zoom |
| Release 0.2.9 | **Released** | Gives a band pipe no size its width rules out, so a wide main is not counted as a branch size from a nearby label or a touching run, and reports those metres as unsized |
| Release 0.3.0 | **Released** | Adds `summary`, which reads a sheet once and gives the scale and its check, each legend system's length, unlisted colours, symbol kinds by legend caption and named rooms in one call, with checks that name the command to settle each; reads a scale bar drawn as one box per cell; and lists every named room in `area`, to the wall centre lines for band walls |
| Release 0.3.1 | **Released** | Writes the summary tables as a workbook with `--xlsx`; places an enlarged plan from where its lines cross when no shared length places it; and measures a two-edge pipe on its centre line through each corner and tee, with a `two edges, one pipe` check |
| Release 0.3.2 | **Released** | Takes off visible layers by default, flags mixed-scale lengths and reads architectural scales in inches per foot |
| Release 0.3.3 | **Released** | Keeps a detail or section caption from setting the sheet's scale; `summary` leaves a detail out of the totals and adds a second plan at its own scale |
| Release 0.3.4 | **Released** | Measures walls drawn as knock-outs, draws fills in `render`, and makes `summary --save` JSON match the printed summary beside views at their own scale |
| Release 0.3.5 | **Released** | `summary` describes a sheet drawn only with filled shapes, and measures a sheet whose legend captions hold invisible format characters or that has more than 60 colours with runs, and adds up only what the legend names (a breaking change) |
| Release 0.3.6 | **Released** | Leaves hatch out of pipe lengths, stops plan labels joining a swatch legend, keeps the legend of a sheet drawn turned, reads as-indicated and section-scale sheets at the plan's scale, refuses a collapsed `overlap` fit and names unassigned colours from their labels |
| Release 0.3.7 | **Released** | Adds `bill`, which writes one bill workbook for a set of sheets from their saved summaries; reads picture legends; keeps wall greys and plan columns from being a legend on sheets with no layers; and words `timed_out` for the shell call's deadline |
| Release 0.3.8 | **Released** | Keys each summary in `bill` by its true page, so a picture page no longer collides with page 1, and lists picture-only pages as not measured |
| Release 0.3.9 | **Released** | Adds `bill --sheet` and `--storeys` with a building Summary sheet, lists a symbol drawn in several styles once under `symbols --by style`, and writes one picture of every symbol kind with `symbols --kinds-out` and `--key` |
| Release 0.3.10 | **Released** | Gives each `symbols` kind the labels beside it (`near_labels`); makes `bill` take only sealed, unchanged summaries and overlaps, count each storey of a floor named as a range, and file an unlisted colour by its pipe labels; stamps the workbooks of `bill` and `summary --xlsx` and adds `bill --check`; adds `summary --exclude` and counts a same-scale floor and ceiling overlap once |
| Release 0.3.11 | **Released** | Adds `labels --count`, which counts the labels of exactly one text, and `bill --counts`, which prices them per floor; and makes `bill`'s `same_scale_views` head line give the metres netted |
| Release 0.3.12 | **Released** | Adds `edit`'s `delete_markup` and `highlight_text`, label removal and exact source colours; makes `bill` take metres only from summaries, file a layer by `--assign`, price `tags` saves and end with an `answer` table kept in the workbook, and adds `bill --rooms`; makes `labels --count` list near spellings and leave the legend box out; gives `tags` frames as geometry; makes `summary` name storeys, tag series and pipe layers; makes a doubtful legend make no system; marks Hebrew stroke-font text that lost letters as unreliable; and reads inch fractions, feet-inch dimensions, metric signs and size-then-code labels |
| Release 0.3.13 | **Released** | Makes `bill` file a colour the legend leaves out by the legend's own words and show each labelled colour's evidence, and net each floor's sheets on that floor's general sheet; lets `summary --system` and `--legend-from` name systems when the legend is elsewhere; names a bilingual legend's rows by their whole line when captions lost letters; gives a legend's tag rows (flows, duct sizes) no confidence; pairs `tags` only inside one frame; reads pipes plotted as outlines and dash-dot breaks as one line; reads slope ratios, numbered and feet scale bars; adds `--units ft` and square-foot areas; and makes `summary` name pipe measured outside the main view (a key plan or title strip), which `bill` repeats until excluded or confirmed |
| Release 0.3.14 | **Released** | Makes `edit` change text and ink inside a reused block, copying a block drawn more than once for the one placement edited; makes `summary --exclude` refuse boxes that leave out all of a system unless they split off a part of the plan (`--part-mm`), give the use printed beside a level list's storeys, and count each legend or key sample placed on the sheet, a plan symbol with a note beside it not taking the key's kind (`legend_placed`, `symbols --key` without `--kinds-out`); makes `bill` name what the sheets show and it does not file (a `Rooms` sheet by default, riser and tag-series gaps, near spellings, unfiled label kinds, one-label colours, pipe per counted head, a filing rules row); and makes `labels --count` list each `\|` variant's own count and refuse a variant that shares no word with its text unless `--same-item` |
| Release 0.3.15 | **Released** | Makes `summary` refuse to empty or cut a system whose runs carry its own labels (`--empties` on such a system, boxes that leave out `--cut-share` percent or more of it); marks a `--system` colour labelled on fewer than 2 runs `asked`, which `bill` keeps out of the totals and asks about until `bill --confirm` takes it in; makes the `scale` check say plainly that a stated scale is taken as true when the sheet has no scale bar and no written dimension to check it; and states a provider-neutral reason for the 1568 px PNG side limit, with a test that holds it |
| Release 0.3.16 | **Released** | Makes `summary` tell the floors the sheet itself covers, read from its title block, from those its level list only names, and `bill` ask for the listed floors no sent sheet covers; keeps a sheet's notes and has `bill` list the notes that differ between sheets on `Gaps`; refuses `bill --not-quantity` for a label naming a pipe system; files a legend colour shared by several systems under its combined row; passes two edges with one size label as one pipe; records the room labels read in `bill`'s answer; names the floors where a counted legend symbol is placed nowhere; and lets an owner's `--sheet` keep a title of the bill's own, the bill's sheet taking ` (drawing)` or `--own-title` |
| Release 0.3.17 | **Released** | Makes `bill`'s `placed_zero` name a legend symbol placed nowhere in its own colour even where its shape is drawn in another colour, with those other marks as a question, and name no caption that is not a symbol (`--not-symbol`); makes `summary --exclude` keep a symbol key inside a box it leaves out; refuses `summary --empties` for a legend system's run drawn in its own sample style (`--legend-style-m`), a reasoned `--empties '<system>=<reason>'` going into `bill`'s answer with its metres; words `bill`'s rooms note for a `--no-rooms` workbook with one way to hand the rooms in; and refuses `bill --assign` of a colour a summary holds for the owner until `--confirm` names its system |
| Release 0.3.18 | **Released** | Reads font text as the glyph the font draws where a font's `ToUnicode` map names other letters, so legend captions, labels and room names read right on sheets from writers with that fault, and has `summary` name under `not_read` (and `bill` on `Gaps`) the font text it cannot read; makes `area` keep a room's space and a section's or riser diagram's storey bands off the voids it takes off (`--view`); and makes `summary --exclude` count no piece of a key sample its edge cuts as a placed symbol |
| Release 0.3.19 | **Released** | Makes `summary --exclude` read every symbol from the whole sheet and leave a box's marks out by their middle, as `measure --exclude` leaves out a run, so a symbol key inside a box still names its kinds as the plain summary does, no piece a box's edge leaves is counted, and `bill`'s counts and `placed_zero` follow |
| Release 0.3.20 | **Released** | Makes `bill` refuse an `--assign` of a colour it would itself hold for the owner (labels naming a system on fewer than `--min-label-runs` of its runs) until `--confirm` names that system; makes `summary` refuse a `--system` whose selector takes a legend colour and measures under `--legend-style-m` metres of it while that legend system's own-style runs reach that length, `--empties` with a reason taking it; and adds a test that a `--key` inside the caller's own `--exclude` box keeps its samples |
| Release 0.3.21 | **Released** | Makes `bill --rows` read a row in any office's metre spelling (`m net`, `lm`, `מ'`, `м`, `م` and the like) as metres; has `layers --by fill` and `summary` give, for each colour outside the legend, the one legend system whose swatch it resembles (`--resemble-within`, kept in the save, printed on request); has `bill` call an `--assign` that files such a colour under that system `filed by resemblance`; and adds `summary --open`, which measures pipe whose building or floor is open apart from every total, `bill` counting it once and asking the owner whose it is |
| Release 0.3.22 | **Released** | Makes `summary --legend` with a box that cuts off a legend row list that row's pipe under `unassigned` with its metres, the check `legend rows left out` naming the row; makes `summary` refuse any `--empties` reason for a legend system's own-style runs inside the main view; puts each system `bill --confirm` takes in into the answer (`confirmed`, `must_ask`); and holds a `bill --min-label-runs` under the default that files a held colour until `--confirm` names its system |
| Release 0.3.23 | **Released** | Reads the flow arrows of a large sheet by the ends of their strokes, so `edit --check` and `add_arrow` no longer slow down with the square of the stroke count; the arrows and the output are unchanged |
| Release 0.3.24 | **Released** | Adds `edit --check --keep-out`, which tests an edit against areas the caller names in sheet points: the line inside each area before and after, where new line enters, any line of the edited run's style still there, and the unchanged runs each new path crosses that the old run did not; without the flag the output is unchanged |
| Release 0.3.25 | **Released** | Adds `bill --outside '<group>=<reason>'` and an `outside` column in `--rows`: pipe outside the approved quantity is in no floor, set or building total and has a subtotal of its own, so the bill's last row is the quantity the answer gives; refuses a group whose given name says it is outside until `--outside` or `--in-total` says which it is; without such a group the output is unchanged |
| Release 0.3.26 | **Prepared** | Makes `bill --outside` refuse a system the legend names, by its own name, by a name `summary --system` or `--assign` gave its line, or by the colour or layer that files it: `--outside` is only for unverified or background lines; every other bill is unchanged |

## 3. Workstreams

| ID | Workstream | Who | Scope |
| --- | --- | --- | --- |
| A | Owner actions | Owner | npm sign-in and token (§7); drawings from other offices; a reference takeoff for them |
| B | AXI build | Developer | Implementation plan T1 to T21 |
| C | Live qualification | Developer, with the owner's drawings | T22, T25, and M8 |
| D | Comis pack | Developer, with Comis reviewers | C1 to C6; T26 to T30 |
| E | Later | Developer and owner | Design §12, phase 5 |

## 4. Milestones and gates

A milestone is done only when its gate passes. Every gate is a command or a proof.

| ID | Milestone | Stream | Depends on | Exit gate | Status |
| --- | --- | --- | --- | --- | --- |
| M0 | Facts from real drawings | C | — | A prototype reads layers, labels and scale from real sheets, and its totals are compared with a person's | **Done 2026-11-20** |
| M1 | The reader | B | M0 | `test/unit/pdf.test.ts` passes: six file shapes, refusals | **Done 2026-11-20** |
| M2 | The sheet | B | M1 | `test/unit/shx.test.ts` and `drawing.test.ts` pass: exact answers on the sample sheet | **Done 2026-11-20** |
| M3 | The tool | B | M2 | `npm run check`, `npm run build`, `npm run test:dist` and `check-package` pass | **Done 2026-11-20** |
| M4 | Live qualification and repository | C | M3 | `npm run live` passes L1 to L9 with every length within 10%; the repository is public with CI green on `main` | **Done 2026-11-20** |
| M5 | Release 0.1.0 | B | M4, A1 | `npm view drawing-axi dist.attestations` names this repository; the live gate passes on the installed package | **Done 2026-11-20** |
| M6 | Comis decision and pack | D | M5 | The decision record, C1 to C5 merged; the pack builds and its doctor finds the exact version; `pnpm gate` green | **Done 2026-11-20** (comisai/comis#4517; static gate and pack stages, see the pull request for the tiers) |
| M7 | Comis live test | D | M6 | C6: a scripted stage with the pack installed; a live scenario in which a real model produces a takeoff of the made-up sheet with every length right; then the owner's run on a test stack with a real drawing | **Live scenario passed 2026-11-20** (comisai/comis#4518, three keyed runs, USD 0.50 in all). The owner's run with a real drawing is M9 |
| M8 | Other offices | C | M5, A2 | The live gate passes on drawings from at least two more design offices, or the gaps are named and `info` reports them | **Done 2026-11-20** (one office measured; one reported as pictures) |
| M9 | The owner uses it | D | M7 | One real bill of quantities drafted through the chief of staff on the owner's own install | After M7 |
| M10 | Later features | E | M8 | Each by demand, with a drawn test and a live check | Later |

## 5. Dependencies

```mermaid
flowchart LR
  M0["M0 Facts<br/>done"] --> M1["M1 Reader<br/>done"]
  M1 --> M2["M2 Sheet<br/>done"]
  M2 --> M3["M3 Tool<br/>done"]
  M3 --> M4["M4 Live gate, repository"]
  M4 --> M5["M5 Release 0.1.0"]
  A1["A1 npm sign-in<br/>and token"]:::owner --> M5
  M5 --> M6["M6 Comis decision and pack"]
  M6 --> M7["M7 Comis live test"]
  M7 --> M9["M9 Owner uses it"]
  M5 --> M8["M8 Other offices"]
  A2["A2 drawings from<br/>other offices"]:::owner --> M8
  M8 --> M10["M10 Later features"]
  classDef owner fill:#fff4d6,stroke:#b7791f;
```

**Critical path, now:** M9, then M8. The package is released, the Comis pack pins it by its npm integrity and checks its provenance, and the live scenario passes.

## 6. Schedule

These are estimates for one developer from 20 November 2026. They exclude review queues.

| Milestone | Target | Holds if |
| --- | --- | --- |
| M0 to M3 | **Done 20 Nov** | |
| M4 | **Done 20 Nov** | |
| M5 | **Done 20 Nov** | |
| M6 | **Done 20 Nov** | |
| M7 | **Done 20 Nov** (the live scenario) | |
| M8 | **Done 20 Nov** | |
| M9 | After M7 | The owner's install has the apps pack |

## 7. Owner actions

**A1. npm, once, about five minutes. Done 2026-11-20.** The release workflow publishes with a token and signs provenance with its own identity.
1. Sign in to npmjs.com with the account that owns `ituran-axi` and `priority-axi`.
2. Create a granular access token with read and write access to **all packages**, so that it may create the new package name `drawing-axi`. A token limited to the two existing packages cannot publish a new one.
3. Store it as the `NPM_TOKEN` secret of this repository's `npm` environment: `gh secret set NPM_TOKEN --env npm --repo comisai/drawing-axi`, then paste the token.
4. Tell the developer. The developer pushes the `v0.1.0` tag; the workflow publishes.

After the first release, the token can be narrowed to this package, or replaced by trusted publishing ([releasing](releasing.md)).

**A2. More drawings.** Plumbing or fire plans as PDF from two or more other design offices, each with a person's lengths for a few systems if any exist. They stay on the owner's machine; the live plan names them by path.

**A3. A real request.** After M7: send a drawing to the chief of staff and ask for a bill of quantities.

## 8. Decisions

| ID | Decision | Chosen | Decides |
| --- | --- | --- | --- |
| N1 | An own PDF reader or a general library | An own reader, about 1,400 lines, no new dependency (design §4, option E) | Developer (decided) |
| N2 | Where sizes come from | Labels written along runs only; a size alone is a tag's (design §7.5). Unlabelled pipe stays unsized. | Developer (decided) |
| N3 | What the tool knows about trades | Nothing. Layer-to-system mapping comes from the legend and the skill. | Developer (decided) |
| N4 | Real drawings in the repository | Never. Tests draw their own sheet. | Developer (decided) |
| N5 | The package name and owner | `drawing-axi`, under `comisai`, public, MIT, as the other two AXIs | Owner (asked for it) |
| C1 | Which Comis pack ships it | The apps pack, beside `priority-axi` and `ituran-axi`: the first owners who need it are the ones who have that pack. A pack of its own can follow if owners without those services ask. | Comis maintainers |
| C2 | Does the skill need a connected service | No. The tool reads a local file. | Comis maintainers |
| W1 | Should the skill draft a Priority order from a takeoff | Offer it only when Priority is connected, as a draft that waits for the owner's card | Owner |

## 9. Live test cadence and rules

**When to run it:**

| Run | Command | Purpose |
| --- | --- | --- |
| While changing the reader, runs, sizes or scale | `npm run live -- --plan <plan>` | Catch a regression on real sheets before review |
| Before each release | `npm run build && npm run live -- --plan <plan>` | Gate M5 and every later release |
| After the release | The same, with the installed package on `PATH` | The published bytes behave like the built ones |
| When a new office's drawings arrive | A new plan file | M8 |

**Rules:**
- **Drawings never enter the repository,** an issue or a pull request. They belong to their makers and their clients.
- **Plans are private.** A plan names files by path and holds a person's numbers.
- **Reports stay private.** They are gitignored, mode 0600, name sheets by position, and hold layer names and numbers.
- **Never in public CI.**
- **A pull request carries the summary line only,** and only if the drawings' owner allows it.

**In Comis (M7):**
- The scripted stage and the live scenario use the made-up sample sheet, so the record can be public.
- The live scenario uses a real model. It runs only with the owner's authorization and a spend ceiling, and writes a record.
- The owner's run with a real drawing happens on a test stack. Its record holds lengths and counts, not the drawing.

## 10. Risks

| ID | Risk | Likelihood | Impact | Mitigation | Owner |
| --- | --- | --- | --- | --- | --- |
| K1 | Other offices' PDFs keep no layers or no stroke-font comments | Medium | High: lengths by colour only, sizes by eye | `info` says so before anything is measured; `layers --split` and `render`; M8 tests it early | Developer, owner |
| K2 | A scaled-down print is measured at its stated scale | Medium | High: every length wrong by one factor | `scale` reports "no scale bar found"; the skill checks one known length first; `--pt-per-m` | Developer |
| K3 | A label is given to the wrong pipe | Medium | Medium: a wrong size on a real length | The fit rule and the group rule (P3 to P5); live L6; `labelled_m` shows how much of a size is direct | Developer |
| K4 | The reader meets a PDF it cannot read | Medium | Low: it refuses, with a `qpdf` command | Fail closed; add the shape to the test writer | Developer |
| K5 | A hostile file exhausts memory or time | Low | Medium | Bounds on bytes, decoded bytes, nesting and coordinates; `COMIS_DEADLINE`; the Comis workbench's own limits | Developer |
| K6 | A drawing's text steers the model | Low | Medium | Text safety; the skill treats labels as data; the draft goes to the owner, and an order waits for the owner's card | Developer |
| K7 | A draft is taken for a checked bill | Medium | High | Every row has a source and a basis; unsized and unmeasured items are listed; the skill says "draft" in its answer | Developer, owner |
| K8 | A client's drawing leaks into a public place | Low | High | N4; the pull request template; reports by position; the plan file outside the repository | Developer |
| K9 | The npm token cannot create a new package | Medium | Low: the release waits | A1 step 2 says what the token needs | Owner |
| K10 | The evidence comes from one office and one project, and layer choices were made with the reference in view | Certain today | Medium | Said in design §2; M8 | Developer |

## 11. Files

| File | Purpose |
| --- | --- |
| `docs/drawing-axi-design.md` | What and why: what the files hold, options, commands, behavior, the Comis changes |
| `docs/drawing-axi-implementation-plan.md` | How: layout, module contracts, tasks T1 to T30, test plan, live test spec |
| `docs/drawing-axi-master-plan.md` | When and who: milestones, gates, owner actions, decisions, risks |
| `docs/recipes.md` | Tested command combinations for common questions |
| `docs/releasing.md` | How a version reaches npm |
| `test/live/drawing-live.mjs` | The live test |
| `test/live/plan.example.json` | The shape of a plan file |
| `test/fixtures/` | The test PDF writer and the sample sheet |
| `src/` | The reader, the sheet functions, the commands and the AXI runtime |
