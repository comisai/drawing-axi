# Changelog

## Unreleased

- A scale caption that names a detail or section view (`detail`, `section`, `enlarged`, `typical`; Hebrew `פרט`, `חתך`, `הגדלה`) no longer sets the sheet's scale while another scale caption names no such view, however near the detail sits to the largest drawing. A plan captioned `Scale 1:100` by its title with `Detail ... | Scale 1:20` beside its pipes now reads 1:100. The detail's ratio stays in `stated` and `conflict`, the `one scale` check still fails, and length rows still carry `scale_warning`: leave the detail out with `--exclude`, or measure it with `--region` and its own `--scale`.

## 0.3.2

- Takeoffs now use the default PDF layer visibility. Totals can decrease when a sheet contains a switched-off revision. The `info.layers` text includes the number switched off when applicable. To inspect archived ink, pass `--include-off` to `layers`, `runs` or `measure`. Included hidden layers are labelled `(switched off)` in the layer list.
- When the sheet states conflicting scales, including a bare ratio on a detail, length rows in `layers`, `runs`, `measure` and `summary` can carry an optional string field named `scale_warning` in TOON and saved JSON. It names the ratio used and another ratio on the sheet. The summary line marks the total `(provisional)`. The workbook includes the warning on Systems and Sizes rows and on the Drawing sheet. Preserve the warning when copying lengths into a takeoff. Use `measure --region` with the view's scale or `--exclude` to omit the detail before using the total.
- Architectural captions such as `1/8" = 1'-0"` now produce a ratio of `1:96`. Length fields remain in metres.
