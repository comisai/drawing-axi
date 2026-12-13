// Run the full seeded matrices through the same dispatcher as the binary.
// Avoid starting a new process for each combination of sheet conventions.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { main as dispatch } from '../src/cli/run.ts';
import { body, tempDir } from './helpers.ts';

const { main }: { main: typeof dispatch } = await import(
  process.env.DRAWING_AXI_BIN === 'dist'
    ? '../dist/cli/run.js'
    : ('../src/cli/run.ts' as string)
);

export function accuracyCli() {
  const dir = tempDir();
  const run = async (...args: string[]) => {
    let output = '';
    const code = await main(args, {
      cwd: dir,
      env: {},
      now: () => new Date(),
      stdout: (s) => {
        output += s;
      },
    });
    assert.equal(code, 0, output);
    return body(output);
  };
  const read = (name: string) =>
    JSON.parse(readFileSync(join(dir, name), 'utf8'));
  return { dir, run, read };
}
