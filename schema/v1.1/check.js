#!/usr/bin/env node
/**
 * Checks an Ansybl 1.1 feed root against ANSYBL-CORE and ANSYBL-CHUNK, and
 * every object against schema/ansybl-1.1.schema.json.
 *
 *   node v1.1/check.js <directory | https://…/feeds/<fingerprint hex>>
 *
 * Exits 0 when the feed passes, 1 when it does not.
 */
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { checkFeedRoot } from './ansybl11.js';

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

async function main() {
  const target = process.argv[2];
  if (!target) {
    console.error('usage: node v1.1/check.js <feed root directory or URL>');
    process.exit(2);
  }
  const remote = /^https?:\/\//.test(target);
  const root = remote ? target.replace(/\/+$/, '').replace(/\/feed\.ansybl$/, '') : resolve(target);
  const getFile = remote
    ? async (path) => {
        const res = await fetch(`${root}/${path}`);
        return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
      }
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
