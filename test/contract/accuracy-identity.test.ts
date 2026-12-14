import { execFileSync } from 'node:child_process';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';

it('matches the frozen outputs on 0.4.2 inputs, including current bill workbooks', () => {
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
