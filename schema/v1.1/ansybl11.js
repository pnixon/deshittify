/**
 * Ansybl 1.1 reference code: canonical form, signing, hashing, a publisher for
 * chunked feeds, and a checker.
 *
 * Written to be read alongside docs/ANSYBL-CORE.md and docs/ANSYBL-CHUNK.md;
 * section numbers in comments point there. It favours clarity over speed and
 * covers public feeds (posts). Envelope encryption (ANSYBL-PM §3) is not here.
 */
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { blake3 } from '@noble/hashes/blake3';

// ---------------------------------------------------------------- constants

export const VERSION = 'https://ansybl.org/version/1.1';
export const ZERO_HASH = 'b3:' + '0'.repeat(64); // CORE §3.2
export const SEAL_MAX_BYTES = 65536; // CHUNK §5.4
export const SEAL_MAX_ENTRIES = 500; // CHUNK §5.4
const FEED_TYPES = ['posts', 'replies', 'likes', 'boosts', 'private'];
const POSTS_CONTROL_TYPES = ['redaction', 'redacted', 'moved'];
const PRIVATE_TYPES = ['envelope', 'channel_message', 'channel_rekey', 'redaction', 'redacted', 'moved'];

// ---------------------------------------------------------- canonical form

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/**
 * RFC 8785 (JCS) serialization (CORE §4.1). ECMAScript's JSON.stringify already
 * serializes numbers and strings the way RFC 8785 requires; what it adds is
 * member ordering by UTF-16 code units and rejecting lone surrogates.
 */
export function canonicalize(value) {
  if (value === null || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new Error('canonicalize: non-finite number');
    return JSON.stringify(value);
  }
  if (typeof value === 'string') {
    if (LONE_SURROGATE.test(value)) throw new Error('canonicalize: lone surrogate');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (typeof value === 'object') {
    // Array.prototype.sort with no comparator compares UTF-16 code units, as RFC 8785 requires.
    const keys = Object.keys(value).sort();
    return '{' + keys.map((k) => {
      if (value[k] === undefined) throw new Error(`canonicalize: undefined member ${k}`);
      return canonicalize(k) + ':' + canonicalize(value[k]);
    }).join(',') + '}';
  }
  throw new Error(`canonicalize: cannot serialize ${typeof value}`);
}

export const canonicalBytes = (value) => Buffer.from(canonicalize(value), 'utf8');

// ----------------------------------------------------------------- encodings

const STRICT_B64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/** Decodes standard padded base64, refusing anything Buffer would silently accept. */
export function fromBase64(text, expectedLength) {
  if (!STRICT_B64.test(text)) throw new Error('malformed base64');
  const bytes = Buffer.from(text, 'base64');
  if (bytes.toString('base64') !== text) throw new Error('non-canonical base64');
  if (expectedLength !== undefined && bytes.length !== expectedLength) {
    throw new Error(`expected ${expectedLength} bytes, got ${bytes.length}`);
  }
  return bytes;
}

/** Parses a prefixed value such as `ed25519:…` into its raw bytes (CORE §3.1). */
export function decodePrefixed(value, prefix, length) {
  if (typeof value !== 'string' || !value.startsWith(prefix + ':')) {
    throw new Error(`expected a ${prefix}: value`);
  }
  return fromBase64(value.slice(prefix.length + 1), length);
}

export const hashHex = (bytes) => 'b3:' + Buffer.from(blake3(bytes)).toString('hex'); // CORE §4.4

// --------------------------------------------------------------------- keys

const ED25519_PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const X25519_PKCS8 = Buffer.from('302e020100300506032b656e04220420', 'hex');

/** An Ed25519 identity from a 32-byte seed. */
export function identityFromSeed(seed) {
  const privateKey = createPrivateKey({ key: Buffer.concat([ED25519_PKCS8, seed]), format: 'der', type: 'pkcs8' });
  const raw = Buffer.from(createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url');
  return {
    privateKey,
    publicKeyRaw: raw,
    publicKey: 'ed25519:' + raw.toString('base64'),
    fingerprint: hashHex(raw), // CORE §4.4: BLAKE3 of the raw 32 bytes
  };
}

/** An X25519 public key (`x25519:` form) from a 32-byte private scalar. */
export function x25519PublicFromSeed(seed) {
  const privateKey = createPrivateKey({ key: Buffer.concat([X25519_PKCS8, seed]), format: 'der', type: 'pkcs8' });
  const raw = Buffer.from(createPublicKey(privateKey).export({ format: 'jwk' }).x, 'base64url');
  return 'x25519:' + raw.toString('base64');
}

function publicKeyObject(ed25519Value) {
  const raw = decodePrefixed(ed25519Value, 'ed25519', 32);
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI, raw]), format: 'der', type: 'spki' });
}

// ------------------------------------------------------------ signing (§4.2)

/** The bytes a signature covers: the whole object minus `signature`. */
export function signingBytes(object) {
  const { signature, ...rest } = object;
  return canonicalBytes(rest);
}

/** Returns a copy of `object` with `signature` set (CORE §4.2). */
export function signObject(object, identity) {
  const sig = sign(null, signingBytes(object), identity.privateKey);
  return { ...object, signature: 'ed25519:' + sig.toString('base64') };
}

/** 'ok', 'bad-signature', or 'malformed' (CORE §3.1 asks for the distinction). */
export function checkSignature(object, publicKey) {
  let sig;
  let key;
  try {
    sig = decodePrefixed(object.signature, 'ed25519', 64);
    key = publicKeyObject(publicKey);
  } catch {
    return 'malformed';
  }
  return verify(null, signingBytes(object), key, sig) ? 'ok' : 'bad-signature';
}

/** Line hash and document hash (CORE §4.4): BLAKE3 of the canonical bytes, signature included. */
export const objectHash = (object) => hashHex(canonicalBytes(object));

// ----------------------------------------------------------------- publisher

const pad6 = (seq) => String(seq).padStart(6, '0');
export const chunkPath = (type, seq) => `${type}/chunk/${pad6(seq)}.ansybl`;

/**
 * An in-memory publisher for one identity. It keeps every feed type's chunks
 * as arrays of signed objects and renders files on demand. A real publisher
 * persists the same state; the rules it follows are the same.
 */
export class Publisher {
  constructor({ seed, kemSeed, feedRoot, manifest, kemKeys }) {
    this.identity = identityFromSeed(seed);
    this.feedRoot = feedRoot ?? `https://example.com/feeds/${this.identity.fingerprint.slice(3)}`;
    this.manifestFields = manifest;
    this.kemKeys = kemKeys ?? [];
    this.kemSeed = kemSeed;
    this.feeds = new Map(); // type -> { chunks: [{ header, entries: [], seal }], total, tip, rewrites: [] }
    this.lists = new Map(); // name -> { title, description?, sources } (public lists, ANSYBL-LIST §3.1)
  }

  /**
   * A signed feed list (ANSYBL-LIST §2). `fields` holds title, sources, and
   * optionally description; pass unlisted for a list served at a private address.
   */
  signList(fields, at, { unlisted = false } = {}) {
    return signObject({
      version: VERSION,
      type: 'feed_list',
      fingerprint: this.identity.fingerprint,
      publisher: this.feedRoot,
      ...fields,
      ...(unlisted ? { unlisted: true } : {}),
      updated_at: at,
    }, this.identity);
  }

  createFeed(type, at) {
    if (!FEED_TYPES.includes(type)) throw new Error(`unknown feed type ${type}`);
    if (this.feeds.has(type)) throw new Error(`${type} already exists`);
    const feed = { chunks: [], total: 0, tip: ZERO_HASH, rewrites: [] };
    this.feeds.set(type, feed);
    this.#openChunk(type, feed, at);
  }

  #openChunk(type, feed, at) {
    const seq = feed.chunks.length;
    const header = signObject({ type: 'chunk_header', feed: type, seq, prev_chunk_tip: feed.tip, created_at: at }, this.identity);
    feed.chunks.push({ header, entries: [], seal: null });
  }

  /** Size of a chunk without its seal: header and entry lines, each with LF (CHUNK §5.4). */
  static chunkSize(chunk) {
    return [chunk.header, ...chunk.entries].reduce((n, line) => n + canonicalBytes(line).length + 1, 0);
  }

  /**
   * Appends an entry. `entry` holds everything but `prev` and `signature`,
   * including its `guid`. Seals first if the entry would break a limit.
   */
  append(type, entry, at) {
    const feed = this.feeds.get(type);
    if (!feed) throw new Error(`no ${type} feed`);
    const signed = signObject({ ...entry, prev: feed.tip }, this.identity);
    let open = feed.chunks.at(-1);
    const lineBytes = canonicalBytes(signed).length + 1;
    if (open.entries.length > 0 && (Publisher.chunkSize(open) + lineBytes > SEAL_MAX_BYTES || open.entries.length + 1 > SEAL_MAX_ENTRIES)) {
      this.seal(type, at);
      open = feed.chunks.at(-1);
    }
    open.entries.push(signed);
    feed.total += 1;
    feed.tip = objectHash(signed);
    return signed;
  }

  /** Seals the open chunk and opens the next (CHUNK §5.3). Empty chunks are never sealed. */
  seal(type, at) {
    const feed = this.feeds.get(type);
    const open = feed.chunks.at(-1);
    if (open.entries.length === 0) throw new Error('must not seal an empty chunk');
    const first = open.entries[0];
    const last = open.entries.at(-1);
    open.seal = signObject({
      type: 'chunk_seal',
      seq: open.header.seq,
      count: open.entries.length,
      bytes: Publisher.chunkSize(open),
      first_guid: first.guid,
      last_guid: last.guid,
      first_ts: entryTimestamp(first),
      last_ts: entryTimestamp(last),
      tip: objectHash(last),
      sealed_at: at,
    }, this.identity);
    this.#openChunk(type, feed, at);
  }

  keyBundle(at) {
    const bundle = {
      version: VERSION,
      type: 'key_bundle',
      identity: this.identity.publicKey,
      fingerprint: this.identity.fingerprint,
      issued_at: at,
    };
    // KEM keys are needed only to receive encrypted content (ANSYBL-PM §2.3).
    if (this.kemKeys.length) bundle.kem_keys = this.kemKeys;
    return signObject(bundle, this.identity);
  }

  manifest(at) {
    return signObject({
      version: VERSION,
      type: 'feed_manifest',
      fingerprint: this.identity.fingerprint,
      feed_root: this.feedRoot,
      feeds: [...this.feeds.keys()],
      ...(this.lists.size ? { lists: [...this.lists.keys()] } : {}),
      ...this.manifestFields,
      updated_at: at,
    }, this.identity);
  }

  index(type, at) {
    const feed = this.feeds.get(type);
    const chunks = feed.chunks.filter((c) => c.seal).map(({ seal }) => {
      const { type: _t, sealed_at: _s, signature: _g, ...summary } = seal;
      return summary;
    });
    const index = { type: 'chunk_index', feed: type, chunks, updated_at: at };
    if (feed.rewrites.length) index.rewrites = feed.rewrites;
    return signObject(index, this.identity);
  }

  head(type, at, index) {
    const feed = this.feeds.get(type);
    const open = feed.chunks.at(-1);
    return signObject({
      type: 'feed_head',
      feed: type,
      seq: open.header.seq,
      open_bytes: Publisher.chunkSize(open),
      open_count: open.entries.length,
      total_count: feed.total,
      tip: feed.tip,
      index_tip: objectHash(index),
      updated_at: at,
    }, this.identity);
  }

  /** Every file under the feed root, as path -> Buffer. JSON documents are pretty-printed. */
  files(at) {
    const out = new Map();
    const json = (o) => Buffer.from(JSON.stringify(o, null, 2) + '\n');
    out.set('feed.ansybl', json(this.manifest(at)));
    out.set('keys.ansybl', json(this.keyBundle(at)));
    for (const [name, fields] of this.lists) out.set(`lists/${name}.ansybl`, json(this.signList(fields, at)));
    for (const [type, feed] of this.feeds) {
      const index = this.index(type, at);
      out.set(`${type}/index.ansybl`, json(index));
      out.set(`${type}/head.ansybl`, json(this.head(type, at, index)));
      for (const chunk of feed.chunks) {
        const lines = [chunk.header, ...chunk.entries, ...(chunk.seal ? [chunk.seal] : [])];
        out.set(chunkPath(type, chunk.header.seq), Buffer.from(lines.map((l) => canonicalize(l) + '\n').join('')));
      }
    }
    return out;
  }
}

/** Entry timestamp (CORE §7.1). */
export const entryTimestamp = (entry) => (entry.type ? entry.created_at : entry.date_published);

// ------------------------------------------------------------------ checker

/**
 * Checks a 1.1 feed root: structure, every signature, the chain across chunks,
 * the seals against the index, and the head's counts and tip (CHUNK §13).
 *
 * `getFile(path)` returns a Buffer, or null if absent; paths are relative to
 * the feed root. `validate`, if given, is a function(object, definitionName)
 * returning a list of schema errors.
 */
export async function checkFeedRoot(getFile, { expectedFingerprintHex, validate, now = Date.now() } = {}) {
  const errors = [];
  const warnings = [];
  const fail = (where, msg) => errors.push(`${where}: ${msg}`);
  const stats = {};

  const loadJson = async (path) => {
    const bytes = await getFile(path);
    if (!bytes) { fail(path, 'missing'); return null; }
    try { return JSON.parse(bytes.toString('utf8')); } catch (e) { fail(path, `not JSON: ${e.message}`); return null; }
  };
  const schema = (where, object, def) => {
    if (validate) for (const e of validate(object, def)) fail(where, `schema: ${e}`);
  };
  const sigCheck = (where, object, key) => {
    const r = checkSignature(object, key);
    if (r !== 'ok') fail(where, r === 'malformed' ? 'malformed signature or key' : 'signature does not verify');
  };

  // 1. Key bundle and manifest (CHUNK §10.1 step 1, CORE §5)
  const bundle = await loadJson('keys.ansybl');
  const manifest = await loadJson('feed.ansybl');
  if (!bundle || !manifest) return { ok: false, errors, warnings, stats };
  schema('keys.ansybl', bundle, 'key_bundle');
  schema('feed.ansybl', manifest, 'feed_manifest');
  const key = bundle.identity;
  sigCheck('keys.ansybl', bundle, key);
  sigCheck('feed.ansybl', manifest, key);
  let fingerprint;
  try { fingerprint = hashHex(decodePrefixed(key, 'ed25519', 32)); } catch (e) { fail('keys.ansybl', `identity: ${e.message}`); }
  if (fingerprint) {
    if (bundle.fingerprint !== fingerprint) fail('keys.ansybl', 'fingerprint is not BLAKE3 of the identity key');
    if (manifest.fingerprint !== fingerprint) fail('feed.ansybl', 'fingerprint differs from the key bundle');
    if (typeof manifest.feed_root !== 'string' || !manifest.feed_root.endsWith('/' + fingerprint.slice(3))) {
      fail('feed.ansybl', 'feed_root does not end with the fingerprint hex');
    }
    if (expectedFingerprintHex && expectedFingerprintHex !== fingerprint.slice(3)) {
      fail('feed root', 'directory name is not the fingerprint hex');
    }
  }
  // KEM keys are required only to receive encrypted content (ANSYBL-PM §2.3).
  const kemValid = (bundle.kem_keys ?? []).some((k) => Date.parse(k.valid_from) <= now && now < Date.parse(k.valid_until));
  const needsKem = (manifest.feeds ?? []).includes('private') || bundle.drop !== undefined;
  if (needsKem && !kemValid) fail('keys.ansybl', 'a publisher with a private feed or a drop needs a currently valid KEM key (ANSYBL-PM §2.3)');
  else if (!needsKem && bundle.kem_keys?.length && !kemValid) warnings.push('keys.ansybl: no listed KEM key is currently valid');
  const ownManifest = `${manifest.feed_root}/feed.ansybl`;

  // 2. Public feed lists (ANSYBL-LIST §3.1)
  for (const name of manifest.lists ?? []) {
    const path = `lists/${name}.ansybl`;
    const list = await loadJson(path);
    if (!list) continue;
    for (const e of checkFeedList(list, bundle, { validate })) fail(path, e);
    if (list.publisher !== manifest.feed_root) fail(path, 'publisher is not the feed root it is served under');
    if (list.unlisted) fail(path, 'a list named in the manifest must not be unlisted');
  }

  // 3. Each feed type
  for (const type of manifest.feeds ?? []) {
    const head = await loadJson(`${type}/head.ansybl`);
    const index = await loadJson(`${type}/index.ansybl`);
    if (!head || !index) continue;
    schema(`${type}/head.ansybl`, head, 'feed_head');
    schema(`${type}/index.ansybl`, index, 'chunk_index');
    sigCheck(`${type}/head.ansybl`, head, key);
    sigCheck(`${type}/index.ansybl`, index, key);
    if (head.feed !== type) fail(`${type}/head.ansybl`, `feed is ${head.feed}`);
    if (index.feed !== type) fail(`${type}/index.ansybl`, `feed is ${index.feed}`);
    if (head.index_tip !== objectHash(index)) fail(`${type}/head.ansybl`, 'index_tip is not the hash of index.ansybl');

    let tip = ZERO_HASH;
    let total = 0;
    let lastGuid = null;
    let movedAway = null; // where of a `moved` entry that leaves this root (CORE §9)
    const guids = new Set();
    for (let seq = 0; seq <= head.seq; seq++) {
      const path = chunkPath(type, seq);
      const bytes = await getFile(path);
      if (!bytes) { fail(path, 'missing'); break; }
      const text = bytes.toString('utf8');
      if (!text.endsWith('\n')) fail(path, 'last line is not LF-terminated');
      const rawLines = text.split('\n').slice(0, -1);
      const lines = [];
      for (const [i, raw] of rawLines.entries()) {
        let parsed;
        try { parsed = JSON.parse(raw); } catch { fail(`${path}:${i + 1}`, 'not JSON'); continue; }
        if (canonicalize(parsed) !== raw) fail(`${path}:${i + 1}`, 'line is not in canonical form');
        lines.push(parsed);
      }
      const [header, ...rest] = lines;
      const sealed = rest.at(-1)?.type === 'chunk_seal';
      const entries = sealed ? rest.slice(0, -1) : rest;
      const seal = sealed ? rest.at(-1) : null;

      // header (CHUNK §5.1)
      if (header?.type !== 'chunk_header') { fail(path, 'first line is not a chunk_header'); continue; }
      schema(`${path}:1`, header, 'chunk_header');
      sigCheck(`${path}:1`, header, key);
      if (header.seq !== seq) fail(`${path}:1`, `seq is ${header.seq}`);
      if (header.feed !== type) fail(`${path}:1`, `feed is ${header.feed}`);
      if (header.prev_chunk_tip !== tip) fail(`${path}:1`, 'prev_chunk_tip does not match the previous chunk');

      // entries (CHUNK §5.2, §6)
      for (const [i, entry] of entries.entries()) {
        const where = `${path}:${i + 2}`;
        schema(where, entry, type === 'private' ? 'private_entry' : 'posts_entry');
        if (type === 'posts' && entry.type && !POSTS_CONTROL_TYPES.includes(entry.type)) fail(where, `type ${entry.type} does not belong in posts`);
        if (type === 'private' && !PRIVATE_TYPES.includes(entry.type)) fail(where, `type ${entry.type} does not belong in private`);
        sigCheck(where, entry, key);
        if (entry.prev !== tip) fail(where, 'prev does not chain to the entry before it');
        if (guids.has(entry.guid)) fail(where, `duplicate guid ${entry.guid}`);
        if (lastGuid !== null && !(entry.guid > lastGuid)) fail(where, 'guid does not sort after the previous one');
        if (entry.type === 'redaction' && !guids.has(entry.target)) fail(where, 'redaction target is not an earlier entry');
        if (movedAway) fail(where, `entry after the move announced at ${movedAway}`);
        if (entry.type === 'moved' && entry.moved_to !== ownManifest) {
          movedAway = where;
          if (manifest.moved_to !== entry.moved_to) fail(where, "moved_to differs from the manifest's moved_to");
        }
        guids.add(entry.guid);
        lastGuid = entry.guid;
        tip = objectHash(entry);
        total += 1;
      }

      const size = Buffer.byteLength([header, ...entries].map((l) => canonicalize(l) + '\n').join(''));
      if (entries.length > SEAL_MAX_ENTRIES) fail(path, `${entries.length} entries (limit ${SEAL_MAX_ENTRIES})`);
      if (size > SEAL_MAX_BYTES && entries.length > 1) fail(path, `${size} bytes before the seal (limit ${SEAL_MAX_BYTES})`);

      if (seq < head.seq) {
        // sealed chunk (CHUNK §5.3, §7)
        if (!seal) { fail(path, 'chunk before the open one has no seal'); continue; }
        const where = `${path}:${lines.length}`;
        schema(where, seal, 'chunk_seal');
        sigCheck(where, seal, key);
        const expect = {
          seq, count: entries.length, bytes: size,
          first_guid: entries[0]?.guid, last_guid: entries.at(-1)?.guid,
          first_ts: entries[0] && entryTimestamp(entries[0]), last_ts: entries.at(-1) && entryTimestamp(entries.at(-1)),
          tip,
        };
        for (const [k, v] of Object.entries(expect)) if (seal[k] !== v) fail(where, `seal ${k} is ${seal[k]}, expected ${v}`);
        const listed = index.chunks?.find((c) => c.seq === seq);
        if (!listed) fail(`${type}/index.ansybl`, `chunk ${seq} is not listed`);
        else for (const [k, v] of Object.entries(expect)) if (listed[k] !== v) fail(`${type}/index.ansybl`, `chunk ${seq} ${k} differs from its seal`);
      } else {
        // open chunk (CHUNK §4)
        if (seal) fail(path, 'open chunk has a seal line');
        if (head.open_bytes !== bytes.length) fail(`${type}/head.ansybl`, `open_bytes is ${head.open_bytes}, chunk is ${bytes.length}`);
        if (head.open_count !== entries.length) fail(`${type}/head.ansybl`, `open_count is ${head.open_count}, chunk has ${entries.length}`);
      }
    }
    if ((index.chunks?.length ?? 0) !== head.seq) fail(`${type}/index.ansybl`, `lists ${index.chunks?.length} sealed chunks, head implies ${head.seq}`);
    if (head.total_count !== total) fail(`${type}/head.ansybl`, `total_count is ${head.total_count}, feed has ${total}`);
    if (head.tip !== tip) fail(`${type}/head.ansybl`, 'tip is not the hash of the last entry');
    stats[type] = { chunks: head.seq + 1, entries: total };
  }

  return { ok: errors.length === 0, errors, warnings, stats };
}

/**
 * Checks a feed list (ANSYBL-LIST §2, §5 step 1) against the key bundle found
 * at its `publisher`. Returns a list of errors; empty means the list may be used.
 */
export function checkFeedList(list, bundle, { validate } = {}) {
  const errors = [];
  if (validate) {
    for (const e of validate(list, 'feed_list')) errors.push(`schema: ${e}`);
    for (const e of validate(bundle, 'key_bundle')) errors.push(`publisher's keys.ansybl: schema: ${e}`);
  }
  if (checkSignature(bundle, bundle.identity) !== 'ok') errors.push("publisher's key bundle signature does not verify");
  let fingerprint;
  try { fingerprint = hashHex(decodePrefixed(bundle.identity, 'ed25519', 32)); } catch (e) { errors.push(`publisher's identity: ${e.message}`); }
  if (fingerprint && (bundle.fingerprint !== fingerprint || list.fingerprint !== fingerprint)) {
    errors.push("fingerprint is not the publisher's");
  }
  if (typeof list.publisher !== 'string' || !list.publisher.endsWith('/' + String(list.fingerprint).slice(3))) {
    errors.push('publisher does not end with the fingerprint hex');
  }
  const sig = checkSignature(list, bundle.identity);
  if (sig !== 'ok') errors.push(sig === 'malformed' ? 'malformed signature' : 'signature does not verify');
  const seen = new Set();
  for (const [i, source] of (list.sources ?? []).entries()) {
    if (seen.has(source.fingerprint)) errors.push(`sources[${i}]: fingerprint listed twice`);
    seen.add(source.fingerprint);
    if (typeof source.feed_root !== 'string' || !source.feed_root.endsWith('/' + String(source.fingerprint).slice(3))) {
      errors.push(`sources[${i}]: feed_root does not end with its fingerprint hex`);
    }
  }
  return errors;
}
