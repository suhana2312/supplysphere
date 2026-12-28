#!/usr/bin/env node
/**
 * Lightweight secret scanner to ensure no API keys, private keys, or real passwords
 * are accidentally committed to source control.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IGNORE_DIRS = new Set(['.git', 'node_modules', '.next', '__pycache__', '.pytest_cache']);
const IGNORE_FILES = new Set(['check_secrets.mjs', '.env.example']);

const PATTERNS = [
  { name: 'Private Key', regex: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'GitHub Token', regex: /\bghp_[A-Za-z0-9]{36}\b/ },
  { name: 'Generic Hardcoded Secret Assignment', regex: /(?:SECRET_KEY|API_KEY|PASSWORD)\s*=\s*['"][A-Za-z0-9_\-+=]{24,}['"]/ },
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (!IGNORE_FILES.has(entry.name)) {
      const ext = path.extname(entry.name).toLowerCase();
      if (['.png', '.jpg', '.jpeg', '.pdf', '.db', '.sqlite', '.lock'].includes(ext)) continue;
      const content = fs.readFileSync(full, 'utf8');
      for (const p of PATTERNS) {
        if (p.regex.test(content)) {
          findings.push({ file: path.relative(root, full), rule: p.name });
        }
      }
    }
  }
}

walk(root);
if (findings.length > 0) {
  console.error('FAIL: Potential secrets detected:');
  for (const f of findings) console.error(`  - ${f.file}: ${f.rule}`);
  process.exit(1);
}
console.log('PASS: No secrets detected across repository files.');
