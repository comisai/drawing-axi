# Changelog

## 0.3.5

- `summary` measures the systems of a sheet whose legend captions hold invisible format characters, such as a soft hyphen (U+00AD), a direction mark or a zero-width space. Before, `measure` refused the group name made from such a caption, and the whole sheet read `no systems measured`, with `measure: A group name is 1 to 60 characters, ...` under `not_read`. A system's name is now its caption without those characters: a caption `legend` prints as `Rain\u00adwater` is the system `Rainwater`. `legend` still prints each caption as the sheet writes it.
  - The names a swatch legend gives its colours, which `measure --bands`, `overlap` and `layers --by fill` use, leave out the same characters, and a code such as `CW` written after a direction mark is read as a code.
  - `measure`'s message for a refused group name now names invisible format characters.
- `summary` measures a sheet with more than 60 colours that carry runs. Before, `measure` refused more than 60 groups, and the sheet read `no systems measured`, with `measure: At most 60 groups in one command.` under `not_read`. It now passes `measure` at most 60: every legend line first, then the colours the legend does not name with the longest runs. A new `colours measured` check, `look`, says how many were measured and names each colour left out with its length (12 by name, then how many more and their metres), and `help` says to measure them with `--group`. Their runs are in no system and no total.
- Output that changes for a reader of `summary` (Comis skills that parse it). No field is renamed or removed, and no command, flag or error code is new.
  - On a sheet whose legend captions hold invisible format characters, or that has more than 60 colours with runs, `systems`, `sizes`, `runs` and the totals are filled where they were empty, and `not_read` loses its `measure` line.
  - On a sheet with more than 60 colours with runs, `checks` gains the `colours measured` check, in the answer, `--save` JSON and the `--xlsx` `Checks` sheet.
  - A system named from a caption with such characters, and a `--bands` group named from such a swatch, no longer hold them.

- `summary` of a sheet drawn only with filled shapes, with no stroked line, no longer says `no lines on this page` while `area` measures its walls. The `summary` line reads such as `1:200; no stroked lines, walls drawn as filled shapes: 2 knock-out walls; area measures gross 338 m², 1 room; checks: 0 pass, 2 open`. This closes the known limit named in 0.3.4.
  - It counts the walls read from the fills in two new lists: `knockout_walls` (`style`, `walls`, `fills`, `thickness_mm`) and `wall_bands` (`style`, `bands`, `thickness_mm`).
  - When `area` closes a floor, it adds `area`, a line that also says how many other closed shapes are not in the outline, `rooms` (`room`, `area_m2`, `centre_m2`) and `area_warnings`. No pipe length is measured.
  - It runs the scale checks, and the `room areas` check when the sheet writes room areas. `--xlsx` adds a `Rooms` sheet and the gross and net areas.
  - A sheet that states no scale says that no wall can be told without one, and asks for `--scale`. A sheet whose fills read as no wall says so.
  - A sheet with such walls and a small picture, such as a logo, is no longer called a picture.
- Output that changes for a reader of `summary` (Comis skills that parse it), only on a sheet with no stroked line that fills a shape darker than a pale tint, and is not mostly picture. No field is renamed or removed, and no command, flag or error code is new.
  - `summary` has the new text above. `file`, `page`, `sheet`, `checks`, `tiles` and `picture` are as before.
  - The `lines` check keeps its name. Its detail is new, and its result is `look` instead of `fail` when `area` measures a floor.
  - New fields: `scale`, `knockout_walls`, `wall_bands`, `rooms`, `rooms_more`, `area`, `area_warnings` and `not_read`. `--save` JSON adds `scale`, `knockout_walls`, `wall_bands`, `rooms`, `area` and `not_read`, with `scale`, `rooms` and `area` shaped as in the `summary` of other sheets, and `area.others` for the closed shapes outside the outline.
  - A sheet with no stroked line and nothing but pale fills, or none, still reads `no lines on this page`, and a picture page is unchanged.
- Known limit: `summary` makes each colour that carries runs and that the legend does not name its own system, and adds it to the total. On a sheet with more than 60 colours, much of that total can be walls, furniture and other background lines. Before using it, read the rows whose `in_legend` is `yes` apart from the rest, and heed a `legend systems measured` check that fails.


## 0.3.4

- `area` reads walls drawn as knock-outs: a grey or black filled shape with a white or pale shape drawn after it over its inside, so the wall is the ring left between the two. The pale shape must lie inside the outer one, and the wall across each of its sides must be about 90 mm to 800 mm thick at the sheet's scale, and at least one room must be 2 m or more both ways and hold 4 m² or more. Chambers, tanks, fittings and symbols are often drawn the same way, so a coloured ring, a ring round a smaller space, and any ring on a sheet with no scale are not walls. The outer shape's edge gives `gross_m2`, and each pale shape is a room under `spaces`, with `centre_m2` to the middle of the ring. One outer shape may hold several rooms with walls between them. A ring drawn as one filled path with an even-odd hole, or with a non-zero hole wound the other way, is read the same way. Shapes are read as drawn, so an L-shaped room measures its outline, not its box. A pale shape drawn before the outer one, or one that only overlaps it, is no wall.
  - The style is named `LAYER@#rrggbb knock-out`, such as `(no layer)@#999999 knock-out`. It is listed in `candidates`, taken by `--layer` (as is a bare layer or `LAYER@#rrggbb`), and named in `outline`. `walls` reads `knock-out walls (a filled shape with a pale one drawn over its inside) 200 mm thick; room outlines follow the edges of the knock-out fills`.
  - When the walls are read by both their faces (filled bands or knock-outs, and no stroked line), a room may now be more than half the floor. `spaces` and `room_labels` list a room that fills most of a one-room building; before, it was taken for the floor and left out.
  - `area --out` draws the knock-out fills under the outline.
- `render` draws fills in their own colours and paint order, under the lines, and keeps a path's hole open. With `--layer`, it draws the chosen layers' fills and the pale shapes drawn over them. The record gains a `fills` field, such as `4 drawn under the lines in their own colours`; `shows` is unchanged. When the picture is too full for every fill, the lines are kept and `fills` says how many fills were left out.
- `info`'s `geometry` adds `(N read as knock-out walls)` after the fill count, and a note names the knock-out style to pass to `area`. `layers --by fill` and `--by style` add a `walls` line for them, and `--save` adds a `knockout_walls` list of `style`, `walls`, `fills` and `thickness_mm`. `symbols` leaves knock-out fills out of its groups, and its `walls` line says so.
- The sheet cache keeps each fill's outline, whether it continues the path of the fill before it, and its fill rule. Entries written by an earlier version are read again from the PDF.

- `summary --save` JSON now matches the printed summary on a sheet with views at another scale. This closes the known limits named in 0.3.3.
  - `runs` lists a second plan's runs, so they add up to the same lengths as `systems` and `sizes`. Each of those runs has two more string fields: `scale`, such as `1:50`, and `note`, `second plan at 1:50, in the total`. The plan's own runs have neither.
  - Rows of `sizes` and `runs` carry `scale_warning` only when `systems` does: when some stated ratio belongs to no view that was told apart.
  - A detail stays out of `systems`, `sizes` and `runs`. It is listed under `views`, as before.
- Where a plan and a second plan share a size of pipes drawn as bands, `width_m` in the saved `sizes` now adds both. It held the plan's alone.
- Output that changes for a reader of these commands (Comis skills that parse them). No command, flag or error code is new.
  - On any sheet with fills, `render` adds a `fills` field, such as `4 drawn under the lines in their own colours`, and its picture and byte count change. `shows` is unchanged.
  - Only on a sheet with knock-out walls:
    - `area` measures where it printed `no line style or filled wall band closes a floor outline here`. The summary, `outline`, `walls`, `spaces`, `candidates` and the `help` hints then describe the style `LAYER@#rrggbb knock-out`.
    - `info`'s `geometry` reads `N strokes, M fills (K read as knock-out walls), ...`, and `notes` gains one entry.
    - `layers --by fill` and `--by style` add a `walls` line, and their `--save` JSON adds `knockout_walls`.
    - `symbols` leaves the knock-out fills out of its groups and says so in `walls`.
  - Where walls are filled bands or knock-outs and no line is stroked, `spaces` and `room_labels` can now list a room that fills most of the floor.
  - `summary --save` JSON, only on a sheet with a view told apart at another scale: `runs` has more rows when there is a second plan, and those rows add `scale` and `note`; rows of `sizes` and `runs` drop `scale_warning` when `systems` has none; `width_m` in `sizes` can grow. The printed `summary` lengths and the workbook's lengths are as in 0.3.3.
- Known limit: `summary` of a sheet that holds fills and no stroked line still reads `no lines on this page`, even when its walls are knock-outs. Use `area` for such a sheet.

## 0.3.3

- A scale caption that names a detail or section view (`detail`, `section`, `enlarged`, `typical`; Hebrew `פרט`, `חתך`, `הגדלה`) no longer sets the sheet's scale while another scale caption names no such view, however near the detail sits to the largest drawing. A plan captioned `Scale 1:100` by its title with `Detail ... | Scale 1:20` beside its pipes now reads 1:100. The detail's ratio stays in `stated` and `conflict`, and length rows from `layers`, `runs` and `measure` still carry `scale_warning`: leave the detail out with `--exclude`, or measure it with `--region` and its own `--scale`.
- `summary` now reads a view captioned at another scale at that scale, and lists it under `views` (and a `Views` workbook sheet) with its own lengths and symbols. A view whose caption names a detail or section is an enlargement of part of the plan, `detail at 1:20, not in the total (enlargement of part of the plan)`: its lengths, symbol counts and floor area are left out of the sheet's, so nothing in it is counted twice. A view at another scale whose caption names neither is a second plan, `second plan at 1:50, in the total`: its lengths are added to the systems, its symbols to the counts, sized at its own scale so its drains are the same kind as the plan's, and its floor and rooms to the area, and the total and the area say `includes a second plan at 1:50`. When every other ratio on the sheet belongs to such a view, the `one scale` check passes and `summary`'s printed lengths and workbook carry no `scale_warning`. When a caption cannot be matched to one drawn view, for example because it sits nearer the plan than the detail, nothing changes: the warning and the `(provisional)` mark stay. `layers`, `runs` and `measure` still measure the whole sheet at one scale and keep the warning. Known limit: views drawn less than about 17 mm apart on paper read as one view, so their captions cannot be matched and the warning and the provisional mark stay.
- Output that changes for a reader of `summary`, only on a sheet where a view is told apart:
  - The `summary` line can add `(includes a second plan at 1:N)` after the systems total, and `detail at 1:N X m apart` for each detail.
  - A new `views` table, after `sizes`, has the columns `view`, `length_m`, `systems`, `symbols`, `area_m2`, `box` and `caption`. `view` reads `detail at 1:N, not in the total (enlargement of part of the plan)` or `second plan at 1:N, in the total`. An empty `systems`, `symbols` or `area_m2` is `-`. The workbook gains a `Views` sheet with the same columns, after `Systems` and `Sizes`, and `workbook_sheets` lists it.
  - `area` can add `(includes a second plan at 1:N)` after the net figure.
  - The `one scale` check reads `pass` where it read `fail`, and its detail says what was done with each view.
  - `--save` JSON of a sheet that is not a picture page always has a `views` array, empty when no view is told apart.
  - Known limits of `--save` JSON: rows of `sizes` and `runs` still carry `scale_warning` when the printed lengths do not, and `runs` does not list a second plan's runs, so they add up to less than `systems`. Take totals from `systems`.

## 0.3.2

- Takeoffs now use the default PDF layer visibility. Totals can decrease when a sheet contains a switched-off revision. The `info.layers` text includes the number switched off when applicable. To inspect archived ink, pass `--include-off` to `layers`, `runs` or `measure`. Included hidden layers are labelled `(switched off)` in the layer list.
- When the sheet states conflicting scales, including a bare ratio on a detail, length rows in `layers`, `runs`, `measure` and `summary` can carry an optional string field named `scale_warning` in TOON and saved JSON. It names the ratio used and another ratio on the sheet. The summary line marks the total `(provisional)`. The workbook includes the warning on Systems and Sizes rows and on the Drawing sheet. Preserve the warning when copying lengths into a takeoff. Use `measure --region` with the view's scale or `--exclude` to omit the detail before using the total.
- Architectural captions such as `1/8" = 1'-0"` now produce a ratio of `1:96`. Length fields remain in metres.
