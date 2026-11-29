import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { delimiter, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const cli = fileURLToPath(new URL(
  '../node_modules/@astryxdesign/cli/clients/cli/bin/astryx.mjs',
  import.meta.url,
));

if (process.platform === 'win32') {
  const projectBin = fileURLToPath(new URL('../node_modules/.bin', import.meta.url)).toLowerCase();
  process.env.Path = (process.env.Path ?? '')
    .split(delimiter)
    .filter((directory) => resolve(directory).toLowerCase() !== projectBin)
    .join(delimiter);
}

const nextDevDir = resolve(rootDir, '.next', 'dev');
if (fs.existsSync(nextDevDir)) {
  fs.rmSync(nextDevDir, { recursive: true, force: true });
}

const openNextDir = resolve(rootDir, '.open-next');
const cacheDir = resolve(rootDir, 'node_modules', '.cache');
const openNextStashDir = resolve(cacheDir, `open-next-doctor-stash-${process.pid}`);
let stashedOpenNext = false;

if (fs.existsSync(openNextDir)) {
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.renameSync(openNextDir, openNextStashDir);
  stashedOpenNext = true;
}

try {
  const result = spawnSync(
    process.execPath,
    ['--max-old-space-size=4096', cli, 'doctor', '--built', '.next'],
    { stdio: 'inherit' },
  );

  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  if (stashedOpenNext && fs.existsSync(openNextStashDir) && !fs.existsSync(openNextDir)) {
    fs.renameSync(openNextStashDir, openNextDir);
  }
}
