#!/usr/bin/env node
/**
 * Writes examples/1.1/: a complete, signed Ansybl 1.1 feed and test vectors.
 *
 *   node v1.1/make-example.js
 *
 * Everything is deterministic (fixed key, fixed times, Ed25519 signatures are
 * deterministic), so running it again reproduces the committed files byte for
 * byte; the tests check that they do.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { blake3 } from '@noble/hashes/blake3';
import {
  Publisher, ZERO_HASH, canonicalize, hashHex, identityFromSeed, objectHash, signingBytes,
} from './ansybl11.js';

// RFC 8032 §7.1, TEST 1. Its public key is d75a9801…511a.
export const SEED_HEX = '9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60';

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
/** A ULID whose time part is `iso` and whose random part is derived from `label`. */
export function exampleUlid(iso, label) {
  let time = BigInt(Date.parse(iso));
  let out = '';
  for (let i = 0; i < 10; i++) { out = CROCKFORD[Number(time % 32n)] + out; time /= 32n; }
  const rand = blake3(Buffer.from(label), { dkLen: 10 });
  let bits = 0n;
  for (const b of rand) bits = (bits << 8n) | BigInt(b);
  let tail = '';
  for (let i = 0; i < 16; i++) { tail = CROCKFORD[Number(bits % 32n)] + tail; bits /= 32n; }
  return out + tail;
}

const post = (slug, iso, fields) => ({
  guid: exampleUlid(iso, slug),
  id: `https://example.com/posts/${slug}`,
  url: `https://example.com/posts/${slug}`,
  date_published: iso,
  ...fields,
});

/** Builds the example feed. Returned for the tests as well as written out. */
export function buildExample() {
  const pub = new Publisher({
    seed: Buffer.from(SEED_HEX, 'hex'),
    manifest: {
      title: 'Field Notes',
      description: 'An example Ansybl 1.1 feed. Every signature and hash in it is real.',
      home_page_url: 'https://example.com',
      language: 'en',
      author: { name: 'A. Publisher', url: 'https://example.com/about' },
    },
  });

  pub.createFeed('posts', '2026-08-01T00:00:00Z');
  pub.append('posts', post('hello', '2026-08-02T09:00:00Z', {
    title: 'Hello',
    content_text: 'First post. No server required.',
    tags: ['ansybl', 'meta'],
  }), '2026-08-02T09:00:00Z');
  pub.append('posts', post('chunks', '2026-08-05T14:30:00Z', {
    title: 'How chunks work',
    content_markdown: 'Entries are appended **oldest first**; sealed chunks never change.',
    content_html: '<p>Entries are appended <strong>oldest first</strong>; sealed chunks never change.</p>',
  }), '2026-08-05T14:30:00Z');
  pub.append('posts', post('photo', '2026-08-09T18:45:00Z', {
    content_text: 'A photo from the walk.',
    attachments: [{
      url: 'https://example.com/media/walk.jpg',
      mime_type: 'image/jpeg',
      width: 1600,
      height: 1200,
      size_in_bytes: 248113,
      alt_text: 'A path through tall grass at dusk',
    }],
  }), '2026-08-09T18:45:00Z');
  // An early seal at an explicit boundary (CHUNK §5.4 allows it), so the example has a sealed chunk.
  pub.seal('posts', '2026-08-10T00:00:00Z');
  pub.append('posts', post('typo', '2026-08-12T08:00:00Z', {
    content_text: 'This post has a tpyo and will be withdrawn.',
  }), '2026-08-12T08:00:00Z');
  pub.append('posts', {
    guid: exampleUlid('2026-08-12T08:05:00Z', 'redact-typo'),
    type: 'redaction',
    target: exampleUlid('2026-08-12T08:00:00Z', 'typo'),
    reason: 'Replaced by a corrected post',
    created_at: '2026-08-12T08:05:00Z',
  }, '2026-08-12T08:05:00Z');
  pub.append('posts', post('reply', '2026-08-14T10:00:00Z', {
    content_text: 'Replying to a post on another site.',
    in_reply_to: 'https://other.example/posts/42',
    _client: 'make-example.js',
  }), '2026-08-14T10:00:00Z');

  // Feed lists (ANSYBL-LIST). The sources are other identities; their feeds are not part of the example.
  const source = (label, host, title) => {
    const { fingerprint } = identityFromSeed(Buffer.from(blake3(Buffer.from(label))));
    return { fingerprint, feed_root: `https://${host}/feeds/${fingerprint.slice(3)}`, ...(title ? { title } : {}) };
  };
  const other = source('ansybl example source: other', 'other.example', 'Other Example');
  const games = source('ansybl example source: games', 'games.example');
  pub.lists.set('follows', { title: 'Who I follow', sources: [other, { ...games, feeds: ['posts'] }] });
  // An aggregator-style list served at an unguessable address, e.g. one person's timeline.
  const unlistedList = pub.signList({
    title: 'Timeline for one reader',
    description: 'Everything this reader follows, as one subscription.',
    sources: [other, games, { fingerprint: pub.identity.fingerprint, feed_root: pub.feedRoot }],
  }, '2026-08-14T10:00:00Z', { unlisted: true });

  return { pub, files: pub.files('2026-08-14T10:00:00Z'), unlistedList };
}

/** Test vectors: the pieces an implementation can check one at a time. */
export function buildVectors(pub) {
  const posts = pub.feeds.get('posts');
  const firstChunk = posts.chunks[0];
  const first = firstChunk.entries[0];
  const second = firstChunk.entries[1];
  const canon = (text) => ({ input: text, canonical: canonicalize(JSON.parse(text)) });
  return {
    about: 'Ansybl 1.1 test vectors. Generated by schema/v1.1/make-example.js; see examples/1.1/README.md.',
    identity: {
      seed_hex: SEED_HEX,
      public_key_hex: pub.identity.publicKeyRaw.toString('hex'),
      public_key: pub.identity.publicKey,
      fingerprint: pub.identity.fingerprint,
      feed_root: pub.feedRoot,
    },
    zero_hash: ZERO_HASH,
    blake3: [
      { input_utf8: '', hash: hashHex(Buffer.alloc(0)) },
      { input_utf8: 'abc', hash: hashHex(Buffer.from('abc')) },
    ],
    canonicalization: [
      canon('{ "b": 1, "a": [true, null, "x"] }'),
      canon('{"é": 1, "z": 2, "A": 3, "_ext": {"y": 0, "x": -0}}'),
      canon('{"n": [1.0, 100, 1e21, 0.000001, 1e-7, 123.456]}'),
      canon('{"s": "line\\nbreak \\u00e9 \\ud83d\\ude00 \\u001f \\"quote\\" \\/"}'),
    ],
    chunk_header: {
      object: firstChunk.header,
      signing_input: signingBytes(firstChunk.header).toString('utf8'),
      line: canonicalize(firstChunk.header),
    },
    first_entry: {
      unsigned: Object.fromEntries(Object.entries(first).filter(([k]) => k !== 'signature')),
      signing_input: signingBytes(first).toString('utf8'),
      signature: first.signature,
      line: canonicalize(first),
      line_hash: objectHash(first),
    },
    second_entry_prev: {
      note: "The second entry's prev is the first entry's line hash.",
      prev: second.prev,
    },
  };
}

async function main() {
  const out = resolve(import.meta.dirname, '..', '..', 'examples', '1.1');
  const { pub, files, unlistedList } = buildExample();
  const root = join(out, 'feeds', pub.identity.fingerprint.slice(3));
  await rm(join(out, 'feeds'), { recursive: true, force: true });
  for (const [path, bytes] of files) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), bytes);
  }
  await writeFile(join(out, 'unlisted-list.ansybl'), JSON.stringify(unlistedList, null, 2) + '\n');
  await writeFile(join(out, 'test-vectors.json'), JSON.stringify(buildVectors(pub), null, 2) + '\n');
  console.log(`wrote ${files.size} files under ${root}`);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) main();
