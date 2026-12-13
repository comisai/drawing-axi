#!/usr/bin/env node
import module from 'node:module';
import { join } from 'node:path';
import { SheetCache } from '../drawing/cache.ts';

// Enable before loading the command table and its readers. Check both
// folders, including an existing compile folder that could be a link.
try {
  const cache = SheetCache.open(process.env);
  if (cache) {
    const compile = SheetCache.at(join(cache.dir, 'compile'));
    if (compile) module.enableCompileCache?.(compile.dir);
  }
} catch {
  // Commands that read a drawing handle invalid cache settings as usual.
}
const { main } = await import('../cli/run.ts');

// A reader that closes early, as in `drawing-axi ... | head`, is a normal end.
process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code === 'EPIPE') process.exit(0);
  throw error;
});

const code = await main(process.argv.slice(2), {
  stdout: (text) => {
    process.stdout.write(text);
  },
  env: process.env,
  now: () => new Date(),
  cwd: process.cwd(),
});

// Never end stdout: it may be a socket the caller's shell also writes to, and
// ending a socket shuts down writing for every process that shares it. An
// empty write's callback runs only after every earlier write has flushed.
process.stdout.write('', () => process.exit(code));
