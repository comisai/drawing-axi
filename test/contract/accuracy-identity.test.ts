import { execFileSync } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

it('preserves 0.4.2 stdout, saves and XLSX bytes outside the accuracy cases', () => {
  execFileSync(
    process.execPath,
    [
      fileURLToPath(
        new URL('../../scripts/identity-goldens.mjs', import.meta.url),
      ),
    ],
    { stdio: 'inherit' },
  );
});
