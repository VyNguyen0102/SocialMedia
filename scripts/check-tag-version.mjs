// Usage: node scripts/check-tag-version.mjs v1.2.3
// Fails if the tag is not the version in package.json.
import { readFileSync } from 'node:fs';

const tag = process.argv[2] ?? '';
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

if (!/^v\d+\.\d+\.\d+$/.test(tag) || tag !== `v${version}`) {
  console.error(`Tag "${tag}" does not match version "${version}" in package.json (expected "v${version}")`);
  process.exit(1);
}
console.log(`Tag ${tag} matches package.json`);
