#!/usr/bin/env node
/**
 * Validates manifest.yml with the same validator `forge lint` uses, without
 * needing `forge login`. Requires the Forge CLI installed globally.
 *
 *   npm run validate:manifest
 */
const { execSync } = require('node:child_process');
const path = require('node:path');

const globalRoot = execSync('npm root -g').toString().trim();
const { validate } = require(path.join(globalRoot, '@forge/cli/node_modules/@forge/manifest'));

(async () => {
  const result = await validate(false, path.join(__dirname, '..', 'manifest.yml'));
  for (const e of result.errors ?? []) {
    console.log(`${e.level ?? 'error'}: ${e.message}${e.line ? ` (line ${e.line})` : ''}`);
  }
  console.log(result.success ? 'manifest.yml is valid' : 'manifest.yml has errors');
  process.exit(result.success ? 0 : 1);
})().catch((error) => {
  console.error(`Validator failed to run: ${error.message}`);
  process.exit(2);
});
