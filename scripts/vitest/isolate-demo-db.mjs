import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll } from 'vitest';

const preconfiguredPath = process.env.NAILS_DEMO_DB_PATH?.trim();

if (!preconfiguredPath) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nails-vitest-'));
  let fileSeq = 0;
  process.env.NAILS_DEMO_DB_PATH = path.join(rootDir, 'demo-db-0.json');

  beforeAll(() => {
    const current = process.env.NAILS_DEMO_DB_PATH?.trim() ?? '';
    if (!current || current.startsWith(rootDir)) {
      fileSeq += 1;
      process.env.NAILS_DEMO_DB_PATH = path.join(rootDir, `demo-db-${fileSeq}.json`);
    }
  });

  process.once('exit', () => {
    try {
      fs.rmSync(rootDir, { recursive: true, force: true });
    } catch {}
  });
}
