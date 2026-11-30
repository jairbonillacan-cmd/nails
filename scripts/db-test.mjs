import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsDir = path.join(root, 'supabase', 'migrations');
const testsDir = path.join(root, 'supabase', 'db-tests');

function listSql(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => path.join(dir, name));
}

const db = new PGlite({ extensions: { btree_gist, pgcrypto } });
const failures = [];

async function apply(label, file, { fatal }) {
  try {
    await db.exec(fs.readFileSync(file, 'utf8'));
    console.log(`  ok   ${label}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`  FAIL ${label}: ${message}`);
    failures.push(label);
    await db.exec('ROLLBACK').catch(() => {});
    if (fatal) {
      console.error(`\n[db:test] Aborted: ${label} must apply cleanly on an empty database.`);
      process.exit(1);
    }
  }
}

console.log('[db:test] Supabase stub (roles anon/authenticated/service_role + auth.*)');
await apply('supabase stub', path.join(root, 'scripts', 'db-test-supabase-stub.sql'), {
  fatal: true,
});

console.log('[db:test] Migrations from an empty database');
for (const file of listSql(migrationsDir)) {
  await apply(path.basename(file), file, { fatal: true });
}
await apply('seed.sql', path.join(root, 'supabase', 'seed.sql'), { fatal: true });

console.log('[db:test] Database tests');
for (const file of listSql(testsDir)) {
  await apply(path.basename(file), file, { fatal: false });
}

await db.close();

if (failures.length > 0) {
  console.error(`\n[db:test] ${failures.length} failure(s): ${failures.join(', ')}`);
  process.exit(1);
}
console.log('\n[db:test] OK');
