# Changelog

## Unreleased

- `summary --save` JSON now matches the printed summary on a sheet with views at another scale. This closes the known limits named in 0.3.3.
  - `runs` lists a second plan's runs, so they add up to the same lengths as `systems` and `sizes`. Each of those runs has two more string fields: `scale`, such as `1:50`, and `note`, `second plan at 1:50, in the total`. The plan's own runs have neither.
  - Rows of `sizes` and `runs` carry `scale_warning` only when `systems` does: when some stated ratio belongs to no view that was told apart.
  - A detail stays out of `systems`, `sizes` and `runs`. It is listed under `views`, as before.
- Where a plan and a second plan share a size of pipes drawn as bands, `width_m` in the saved `sizes` now adds both. It held the plan's alone.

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
