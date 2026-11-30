import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

if (!process.env.NAILS_DEMO_DB_PATH?.trim()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nails-vitest-'));
  process.env.NAILS_DEMO_DB_PATH = path.join(dir, 'demo-db.json');
}
