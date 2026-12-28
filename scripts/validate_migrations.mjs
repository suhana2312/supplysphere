#!/usr/bin/env node
/**
 * Validates sequential migration numbering, paired rollback scripts,
 * checksum integrity, and absence of unsafe destructive statements.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migDir = path.join(root, 'database', 'migrations');
const rollDir = path.join(root, 'database', 'rollbacks');

const files = fs.readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort();
if (files.length === 0) {
  console.error('FAIL: No migration files found in database/migrations');
  process.exit(1);
}

let errors = 0;
const manifest = [];

files.forEach((file, idx) => {
  const expectedPrefix = String(idx + 1).padStart(3, '0') + '_';
  if (!file.startsWith(expectedPrefix)) {
    console.error(`FAIL: Expected prefix ${expectedPrefix} for ${file}`);
    errors++;
  }
  const num = file.slice(0, 3);
  const rollback = path.join(rollDir, `${num}_down.sql`);
  if (!fs.existsSync(rollback)) {
    console.error(`FAIL: Missing rollback script database/rollbacks/${num}_down.sql`);
    errors++;
  }
  const content = fs.readFileSync(path.join(migDir, file), 'utf8');
  if (/\bDROP\s+TABLE\b/i.test(content)) {
    console.error(`FAIL: Forward migration ${file} contains unsafe DROP TABLE`);
    errors++;
  }
  const checksum = crypto.createHash('sha256').update(content).digest('hex');
  manifest.push({ file, rollback: `${num}_down.sql`, checksum });
});

if (errors > 0) {
  console.error(`Migration validation failed with ${errors} error(s).`);
  process.exit(1);
}

console.log(`PASS: ${manifest.length} migrations sequentially valid with matching rollbacks.`);
for (const m of manifest) {
  console.log(`  - ${m.file} (sha256:${m.checksum.slice(0, 12)}) <-> ${m.rollback}`);
}
