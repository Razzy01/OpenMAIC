#!/usr/bin/env node
/**
 * Puts the product name into the translated UI text.
 *
 * Upstream's locale files say "OpenMAIC" in user-facing strings (welcome
 * tour, About, connection messages). This swaps it for the brand name in
 * every locale. It is idempotent: after merging an upstream release, take
 * upstream's locale files if they conflict and run it again.
 *
 *   node scripts/brand/rename-text.mjs          # rewrite files
 *   node scripts/brand/rename-text.mjs --check  # list files still unbranded
 */
import fs from 'node:fs';
import path from 'node:path';

const FROM = 'OpenMAIC';
const TO = 'Studyzi';
const DIRS = ['lib/i18n/locales', 'lib/i18n/workbench-locales'];

const check = process.argv.includes('--check');
const changed = [];

for (const dir of DIRS) {
  for (const name of fs.readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    const text = fs.readFileSync(file, 'utf8');
    const next = text.split(FROM).join(TO);
    if (next !== text) {
      changed.push(file.split(path.sep).join('/'));
      if (!check) fs.writeFileSync(file, next);
    }
  }
}

if (check) {
  console.log(changed.length ? `Still unbranded:\n  ${changed.join('\n  ')}` : 'All brand.');
  process.exitCode = changed.length ? 1 : 0;
} else {
  console.log(changed.length ? `Renamed in ${changed.length} files.` : 'Nothing to rename.');
}
