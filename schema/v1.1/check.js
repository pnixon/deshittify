#!/usr/bin/env node
/**
 * Checks an Ansybl 1.1 feed root against ANSYBL-CORE and ANSYBL-CHUNK, and
 * every object against schema/ansybl-1.1.schema.json.
 *
 *   node v1.1/check.js <directory | https://…/feeds/<fingerprint hex>>
 *   node v1.1/check.js --list <list file or URL> [--keys <keys.ansybl file or URL>]
 *
 * Exits 0 when the feed passes, 1 when it does not.
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { checkFeedList, checkFeedRoot } from './ansybl11.js';

/** Returns validate(object, definitionName) -> list of schema errors. */
export function schemaValidator() {
  const schema = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'ansybl-1.1.schema.json'), 'utf8'));
  const ajv = new Ajv({ allErrors: true });
  addFormats(ajv);
  ajv.addSchema(schema);
  return (object, def) => {
    const validate = ajv.getSchema(`${schema.$id}#/definitions/${def}`);
    return validate(object) ? [] : validate.errors.map((e) => `${e.instancePath || '/'} ${e.message}`);
  };
}

const isUrl = (t) => /^https?:\/\//.test(t);
async function load(target) {
  if (isUrl(target)) {
    const res = await fetch(target);
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  }
  return readFile(target).catch(() => null);
}

/** `--list <file or URL> [--keys <file or URL>]`: checks one feed list (ANSYBL-LIST). */
async function mainList(listTarget, keysTarget) {
  const listBytes = await load(listTarget);
  if (!listBytes) { console.log(`error    cannot read ${listTarget}`); process.exit(1); }
  const list = JSON.parse(listBytes.toString('utf8'));
  const keysAt = keysTarget ?? `${String(list.publisher).replace(/\/+$/, '')}/keys.ansybl`;
  const keyBytes = await load(keysAt);
  if (!keyBytes) { console.log(`error    cannot read the publisher's key bundle at ${keysAt}`); process.exit(1); }
  const errors = checkFeedList(list, JSON.parse(keyBytes.toString('utf8')), { validate: schemaValidator() });
  for (const e of errors) console.log(`error    ${e}`);
  console.log(`${list.sources?.length ?? 0} sources${list.unlisted ? ' (unlisted)' : ''}`);
  console.log(errors.length ? `FAIL (${errors.length} errors)` : 'PASS');
  process.exit(errors.length ? 1 : 0);
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  if (args.includes('--list')) return mainList(flag('--list'), flag('--keys'));
  const target = args[0];
  if (!target) {
    console.error('usage: node v1.1/check.js <feed root directory or URL>');
    console.error('       node v1.1/check.js --list <list file or URL> [--keys <keys.ansybl file or URL>]');
    process.exit(2);
  }
  const remote = isUrl(target);
  const root = remote ? target.replace(/\/+$/, '').replace(/\/feed\.ansybl$/, '') : resolve(target);
  const getFile = remote
    ? async (path) => load(`${root}/${path}`)
    : async (path) => readFile(join(root, path)).catch(() => null);

  const result = await checkFeedRoot(getFile, {
    expectedFingerprintHex: basename(root),
    validate: schemaValidator(),
  });
  for (const w of result.warnings) console.log(`warning  ${w}`);
  for (const e of result.errors) console.log(`error    ${e}`);
  for (const [type, s] of Object.entries(result.stats)) console.log(`${type}: ${s.entries} entries in ${s.chunks} chunks`);
  console.log(result.ok ? 'PASS' : `FAIL (${result.errors.length} errors)`);
  process.exit(result.ok ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
