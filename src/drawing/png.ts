import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AxiError } from '../errors.ts';

/**
 * The most pixels on either side of a PNG preview.
 *
 * A preview is made to be read by a vision model, so it should reach every
 * model as drawn. A picture that is scaled down on the way loses the thin
 * lines and small text it was drawn to show, and two models sent the same
 * file would read different pixels. A side must therefore stay within the
 * smallest of these bounds:
 * - IMAGE_SIDE_BOUND: some agent harnesses scale every image to fit 2000 px
 *   a side, and some APIs take no more when many images share one request.
 * - IMAGE_TILE_BUDGETS: APIs that read a picture in square tiles scale it
 *   down when it covers more tiles than the model's budget. The smallest
 *   budgets for current vision models are 2,500 tiles of 32 px and 4,784
 *   tiles of 28 px.
 *
 * A square is the worst case. 1568 px a side is 49 x 49 = 2,401 tiles of
 * 32 px and 56 x 56 = 3,136 tiles of 28 px, so no route scales a preview
 * down. test/unit/png-side.test.ts holds the constant to these bounds.
 */
export const MAX_PNG_SIDE = 1568;
/** The side, in pixels, that every image is scaled to fit on some routes. */
export const IMAGE_SIDE_BOUND = 2000;
/** The smallest no-scaling tile budgets: tile side in pixels, and tiles. */
export const IMAGE_TILE_BUDGETS: readonly { tile: number; most: number }[] = [
  { tile: 32, most: 2500 },
  { tile: 28, most: 4784 },
];

/** Whether a picture this size reaches a vision model without scaling. */
export function withinImageBounds(width: number, height: number): boolean {
  return (
    Math.max(width, height) <= IMAGE_SIDE_BOUND &&
    IMAGE_TILE_BUDGETS.every(
      ({ tile, most }) =>
        Math.ceil(width / tile) * Math.ceil(height / tile) <= most,
    )
  );
}
const MAX_RASTER_MS = 15_000;
const rasterizer = fileURLToPath(
  new URL(
    import.meta.url.endsWith('.ts') ? './rasterize.ts' : './rasterize.js',
    import.meta.url,
  ),
);

export function renderPng(
  svg: string,
  text: boolean,
  remainingMs: number,
): Buffer {
  const timeout = Math.min(MAX_RASTER_MS, remainingMs);
  const timedOut = () =>
    new AxiError(
      'timed_out',
      'The PNG took too long to draw. Choose fewer layers or a smaller --region.',
    );
  if (timeout <= 0) throw timedOut();
  // Kill a stalled native rasterizer even if it cannot handle a signal itself.
  const result = spawnSync(process.execPath, [rasterizer, text ? 'text' : ''], {
    input: svg,
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: 12 * 1024 * 1024,
    windowsHide: true,
  });
  if ((result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT')
    throw timedOut();
  if (result.error || result.status !== 0 || result.stdout.length === 0)
    throw new AxiError(
      'internal_error',
      'The PNG could not be drawn. Check that the PNG renderer is installed, or use --out with an .svg file.',
    );
  return result.stdout;
}

/**
 * The RGBA pixels of an SVG `width` by `height` pixels, or null when it
 * cannot be drawn in time: for reading pictures, never shown.
 */
export function renderPixels(
  svg: string,
  width: number,
  height: number,
  remainingMs: number,
): Buffer | null {
  const timeout = Math.min(MAX_RASTER_MS, remainingMs);
  if (timeout <= 0) return null;
  const bytes = width * height * 4;
  const result = spawnSync(process.execPath, [rasterizer, 'pixels'], {
    input: svg,
    timeout,
    killSignal: 'SIGKILL',
    maxBuffer: bytes + 1024,
    windowsHide: true,
  });
  if (result.error || result.status !== 0 || result.stdout.length !== bytes)
    return null;
  return result.stdout;
}
