// Ansybl 1.1: the reference checker accepts a correct feed, rejects broken
// ones for the right reason, and the committed example and test vectors are
// exactly what the generator produces.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  canonicalize, checkFeedList, checkFeedRoot, checkSignature, chunkPath, objectHash, Publisher, ZERO_HASH,
} from '../v1.1/ansybl11.js';
import { buildExample, buildVectors, exampleUlid } from '../v1.1/make-example.js';
import { x25519PublicFromSeed } from '../v1.1/ansybl11.js';
import { schemaValidator } from '../v1.1/check.js';

const validate = schemaValidator();
const EXAMPLE = join(import.meta.dirname, '..', '..', 'examples', '1.1');

// Only publishers with a private feed or a drop need KEM keys (ANSYBL-PM §2.3).
const kemKeys = [{ id: 'k1', key: x25519PublicFromSeed(Buffer.alloc(32, 1)), valid_from: '2026-01-01T00:00:00Z', valid_until: '2026-04-01T00:00:00Z' }];

const fromMap = (files) => async (path) => files.get(path) ?? null;
const check = (files) => checkFeedRoot(fromMap(files), { validate });

/** Rewrites one line of a chunk and returns a new file map. */
function editLine(files, path, index, change) {
  const lines = files.get(path).toString('utf8').split('\n');
  lines[index] = change(lines[index]);
  return new Map(files).set(path, Buffer.from(lines.join('\n')));
}

test('the example feed passes every check', async () => {
  const { files } = buildExample();
  const result = await check(files);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.stats.posts, { chunks: 2, entries: 6 });
});

test('the committed example and test vectors match the generator', async () => {
  const { pub, files } = buildExample();
  const root = join(EXAMPLE, 'feeds', pub.identity.fingerprint.slice(3));
  for (const [path, bytes] of files) {
    assert.deepEqual(await readFile(join(root, path)), bytes, `${path} is stale: run node v1.1/make-example.js`);
  }
  const vectors = JSON.parse(await readFile(join(EXAMPLE, 'test-vectors.json'), 'utf8'));
  assert.deepEqual(vectors, JSON.parse(JSON.stringify(buildVectors(pub))));
  const unlisted = JSON.parse(await readFile(join(EXAMPLE, 'unlisted-list.ansybl'), 'utf8'));
  assert.deepEqual(unlisted, buildExample().unlistedList);
});

test('test vectors agree with known values', async () => {
  const vectors = JSON.parse(await readFile(join(EXAMPLE, 'test-vectors.json'), 'utf8'));
  // RFC 8032 §7.1 TEST 1 public key
  assert.equal(vectors.identity.public_key_hex, 'd75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a');
  // BLAKE3 reference values
  assert.equal(vectors.blake3[0].hash, 'b3:af1349b9f5f9a1a6a0404dea36dcc9499bcb25c9adc112b7cc9a93cae41f3262');
  assert.equal(vectors.blake3[1].hash, 'b3:6437b3ac38465133ffb63b75273a8db548c558465d79db03fd359c6cd5bd9d85');
  assert.equal(vectors.second_entry_prev.prev, vectors.first_entry.line_hash);
  assert.equal(vectors.first_entry.unsigned.prev, ZERO_HASH);
});

test('every object validates against the 1.1 schema by its own definition', () => {
  const { pub } = buildExample();
  const posts = pub.feeds.get('posts');
  assert.deepEqual(validate(pub.manifest('2026-08-14T10:00:00Z'), 'feed_manifest'), []);
  assert.deepEqual(validate(pub.keyBundle('2026-08-14T10:00:00Z'), 'key_bundle'), []);
  for (const chunk of posts.chunks) {
    assert.deepEqual(validate(chunk.header, 'chunk_line'), []);
    for (const e of chunk.entries) assert.deepEqual(validate(e, 'posts_entry'), []);
    if (chunk.seal) assert.deepEqual(validate(chunk.seal, 'chunk_seal'), []);
  }
});

test('the schema rejects the shapes the drafts used to show', () => {
  // ANSYBL-CHUNK rev 1 §5.2 example: no id/url/date_published, a `type` of short_text
  const oldEntry = { guid: '01J8XQ', type: 'short_text', content_text: 'x', created_at: '2026-08-14T10:00:00Z', prev: ZERO_HASH, signature: 'ed25519:' + 'A'.repeat(86) + '==' };
  assert.notDeepEqual(validate(oldEntry, 'posts_entry'), []);
  // ANSYBL-PM rev 1 §6 private_head
  assert.notDeepEqual(validate({ type: 'private_head', seq: 1, count: 1, last_guid: 'x', updated_at: '2026-08-14T10:00:00Z', signature: 'x' }, 'feed_head'), []);
  // SPKI-wrapped key (ANSYBL-PM rev 1 §2.3 example) instead of raw 32 bytes
  assert.notDeepEqual(validate('ed25519:MCowBQYDK2VwAyEA11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=', 'ed25519_key'), []);
});

test('an edited entry fails its signature', async () => {
  const { files } = buildExample();
  const path = chunkPath('posts', 0);
  const broken = editLine(files, path, 1, (l) => l.replace('First post.', 'Forged post.'));
  const { errors } = await check(broken);
  assert.ok(errors.some((e) => e.startsWith(`${path}:2: signature`)), errors.join('\n'));
});

test('a dropped entry breaks the chain', async () => {
  const { files } = buildExample();
  const path = chunkPath('posts', 0);
  const lines = files.get(path).toString('utf8').split('\n');
  lines.splice(2, 1); // the second entry
  const { errors } = await check(new Map(files).set(path, Buffer.from(lines.join('\n'))));
  assert.ok(errors.some((e) => e.includes('prev does not chain')), errors.join('\n'));
});

test('a head that hides the newest entry is caught', async () => {
  const { pub } = buildExample();
  const posts = pub.feeds.get('posts');
  const hidden = posts.chunks.at(-1).entries.pop();
  posts.total -= 1;
  posts.tip = objectHash(posts.chunks.at(-1).entries.at(-1));
  const files = pub.files('2026-08-14T10:00:00Z');
  // Serve the real chunk (with the entry) under the head that omits it.
  const chunk = files.get(chunkPath('posts', 1)).toString('utf8') + canonicalize(hidden) + '\n';
  const { errors } = await check(new Map(files).set(chunkPath('posts', 1), Buffer.from(chunk)));
  assert.ok(errors.some((e) => e.includes('tip is not the hash')), errors.join('\n'));
});

test('a non-canonical line is reported even when its signature is fine', async () => {
  const { files } = buildExample();
  const path = chunkPath('posts', 0);
  const broken = editLine(files, path, 1, (l) => JSON.stringify(JSON.parse(l), null, 1).replace(/\n/g, ''));
  const { errors } = await check(broken);
  assert.ok(errors.some((e) => e.includes('not in canonical form')), errors.join('\n'));
});

test('sloppy base64 is malformed, not a bad signature', () => {
  const { pub } = buildExample();
  const entry = pub.feeds.get('posts').chunks[0].entries[0];
  assert.equal(checkSignature(entry, pub.identity.publicKey), 'ok');
  assert.equal(checkSignature({ ...entry, signature: entry.signature.replace(/==$/, '') }, pub.identity.publicKey), 'malformed');
  assert.equal(checkSignature({ ...entry, content_text: 'changed' }, pub.identity.publicKey), 'bad-signature');
});

test('many short entries seal on size and chain across every boundary', async () => {
  // Every entry carries prev and signature, so a line is never under ~200 bytes
  // and the 64 KiB limit is reached long before 500 entries (REVISION-NOTES).
  const pub = new Publisher({ seed: Buffer.alloc(32, 7), manifest: { title: 'Busy' } });
  pub.createFeed('posts', '2026-01-01T00:00:00Z');
  for (let i = 0; i < 1000; i++) {
    const at = new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString().replace('.000Z', 'Z');
    pub.append('posts', { guid: exampleUlid(at, String(i)), id: `https://e.example/${i}`, url: `https://e.example/${i}`, date_published: at, content_text: `#${i}` }, at);
  }
  const { chunks } = pub.feeds.get('posts');
  assert.ok(chunks.length >= 4);
  for (let n = 1; n < chunks.length; n++) {
    assert.ok(chunks[n - 1].entries.length < 500);
    assert.equal(chunks[n].header.prev_chunk_tip, chunks[n - 1].seal.tip);
    assert.equal(chunks[n].entries[0].prev, chunks[n - 1].seal.tip);
  }
  const { errors } = await check(pub.files('2026-02-01T00:00:00Z'));
  assert.deepEqual(errors, []);
});

test('the publisher seals before a chunk would pass 64 KiB', () => {
  const pub = new Publisher({ seed: Buffer.alloc(32, 9), manifest: { title: 'Long' } });
  pub.createFeed('posts', '2026-01-01T00:00:00Z');
  for (let i = 0; i < 20; i++) {
    const at = new Date(Date.UTC(2026, 0, 1) + i * 60000).toISOString().replace('.000Z', 'Z');
    pub.append('posts', { guid: exampleUlid(at, String(i)), id: `https://e.example/${i}`, url: `https://e.example/${i}`, date_published: at, content_text: 'x'.repeat(10000) }, at);
  }
  for (const chunk of pub.feeds.get('posts').chunks) assert.ok(Publisher.chunkSize(chunk) <= 65536);
  assert.ok(pub.feeds.get('posts').chunks.length >= 4);
});

test('canonicalize follows RFC 8785 where the 1.0 canonicalizer does not', () => {
  assert.equal(canonicalize({ n: 1.5e30 }), '{"n":1.5e+30}'); // 1.0 code gives 1.5e+3
  assert.throws(() => canonicalize({ s: '\ud800' }), /lone surrogate/);
});

test('KEM keys are required only with a private feed', async () => {
  const at = '2026-02-01T00:00:00Z';
  const now = Date.parse(at);
  const publicOnly = new Publisher({ seed: Buffer.alloc(32, 3), manifest: { title: 'Public' } });
  publicOnly.createFeed('posts', at);
  assert.equal('kem_keys' in publicOnly.keyBundle(at), false);
  assert.deepEqual((await checkFeedRoot(fromMap(publicOnly.files(at)), { validate, now })).errors, []);

  const withPrivate = new Publisher({ seed: Buffer.alloc(32, 4), manifest: { title: 'Private' } });
  withPrivate.createFeed('posts', at);
  withPrivate.createFeed('private', at);
  const { errors } = await checkFeedRoot(fromMap(withPrivate.files(at)), { validate, now });
  assert.ok(errors.some((e) => e.includes('needs a currently valid KEM key')), errors.join('\n'));

  withPrivate.kemKeys = kemKeys;
  assert.deepEqual((await checkFeedRoot(fromMap(withPrivate.files(at)), { validate, now })).errors, []);
});

/** A publisher with two posts, for the move tests. */
function movable(feedRoot) {
  const pub = new Publisher({ seed: Buffer.alloc(32, 5), feedRoot, manifest: { title: 'Moving' } });
  pub.createFeed('posts', '2026-03-01T00:00:00Z');
  for (const [i, at] of ['2026-03-02T00:00:00Z', '2026-03-03T00:00:00Z'].entries()) {
    pub.append('posts', { guid: exampleUlid(at, `m${i}`), id: `https://e.example/m${i}`, url: `https://e.example/m${i}`, date_published: at, content_text: `#${i}` }, at);
  }
  return pub;
}
const moveEntry = (to, at = '2026-03-04T00:00:00Z') => ({ guid: exampleUlid(at, 'moved'), type: 'moved', moved_to: to, created_at: at });

test('a host move keeps one chain at both locations (CORE §9)', async () => {
  const pub = movable();
  const oldRoot = pub.feedRoot;
  const newRoot = oldRoot.replace('https://example.com', 'https://new.example');
  const at = '2026-03-04T00:00:00Z';
  // 1. append the moved entry, 2. copy, 3. set moved_to at the old root
  pub.append('posts', moveEntry(`${newRoot}/feed.ansybl`), at);
  pub.manifestFields = { ...pub.manifestFields, moved_to: `${newRoot}/feed.ansybl` };
  assert.deepEqual((await check(pub.files(at))).errors, [], 'old root');

  // At the new root the moved entry points at its own manifest, and publishing continues.
  pub.feedRoot = newRoot;
  pub.manifestFields = { title: 'Moving' };
  pub.append('posts', { guid: exampleUlid('2026-03-05T00:00:00Z', 'after'), id: 'https://e.example/after', url: 'https://e.example/after', date_published: '2026-03-05T00:00:00Z', content_text: 'after the move' }, '2026-03-05T00:00:00Z');
  assert.deepEqual((await check(pub.files('2026-03-05T00:00:00Z'))).errors, [], 'new root');
});

test('nothing may follow a move, and the move must match the manifest', async () => {
  const pub = movable();
  const to = 'https://new.example/feeds/x/feed.ansybl';
  pub.append('posts', moveEntry(to), '2026-03-04T00:00:00Z');
  let { errors } = await check(pub.files('2026-03-04T00:00:00Z'));
  assert.ok(errors.some((e) => e.includes("differs from the manifest's moved_to")), errors.join('\n'));

  pub.manifestFields = { ...pub.manifestFields, moved_to: to };
  pub.append('posts', { guid: exampleUlid('2026-03-05T00:00:00Z', 'late'), id: 'https://e.example/late', url: 'https://e.example/late', date_published: '2026-03-05T00:00:00Z', content_text: 'too late' }, '2026-03-05T00:00:00Z');
  ({ errors } = await check(pub.files('2026-03-05T00:00:00Z')));
  assert.ok(errors.some((e) => e.includes('entry after the move')), errors.join('\n'));
});

test('feed lists: the example lists verify (ANSYBL-LIST)', () => {
  const { pub, unlistedList } = buildExample();
  const bundle = pub.keyBundle('2026-08-14T10:00:00Z');
  assert.deepEqual(checkFeedList(pub.signList(pub.lists.get('follows'), '2026-08-14T10:00:00Z'), bundle, { validate }), []);
  assert.deepEqual(checkFeedList(unlistedList, bundle, { validate }), []);
});

test('feed lists: tampering, a wrong publisher, and bad sources are caught', () => {
  const { pub, unlistedList } = buildExample();
  const bundle = pub.keyBundle('2026-08-14T10:00:00Z');
  const has = (errors, text) => assert.ok(errors.some((e) => e.includes(text)), errors.join('\n'));

  // A source swapped in after signing
  const swapped = { ...unlistedList, sources: [...unlistedList.sources.slice(1)] };
  has(checkFeedList(swapped, bundle, { validate }), 'signature does not verify');

  // Signed by someone else, claiming to be this publisher
  const impostor = new Publisher({ seed: Buffer.alloc(32, 8), feedRoot: pub.feedRoot, manifest: { title: 'x' } });
  has(checkFeedList(impostor.signList({ title: 'Fake', sources: [] }, '2026-08-14T10:00:00Z'), bundle, { validate }), "fingerprint is not the publisher's");

  // The same fingerprint twice, and a feed_root that belongs to another identity
  const [a, b] = unlistedList.sources;
  const bad = pub.signList({ title: 'Bad', sources: [a, a, { ...b, feed_root: a.feed_root }] }, '2026-08-14T10:00:00Z');
  const errors = checkFeedList(bad, bundle, { validate });
  has(errors, 'fingerprint listed twice');
  has(errors, 'feed_root does not end with its fingerprint hex');
});

test('feed lists: the manifest may name only public lists that exist', async () => {
  const { pub, files } = buildExample();
  const missing = new Map(files);
  missing.delete('lists/follows.ansybl');
  assert.ok((await check(missing)).errors.some((e) => e.startsWith('lists/follows.ansybl: missing')));

  const unlisted = pub.signList(pub.lists.get('follows'), '2026-08-14T10:00:00Z', { unlisted: true });
  const withUnlisted = new Map(files).set('lists/follows.ansybl', Buffer.from(JSON.stringify(unlisted)));
  assert.ok((await check(withUnlisted)).errors.some((e) => e.includes('must not be unlisted')));
});
