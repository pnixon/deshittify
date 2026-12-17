# Ansybl Chunked Feeds

**Specification ANSYBL-CHUNK, draft revision 2 (2026-12-17)**
Status: Draft for review · Extends Ansybl 1.0 · Part of Ansybl 1.1

The key words MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD NOT,
RECOMMENDED, MAY, and OPTIONAL are to be interpreted as described in RFC 2119.

This document relies on [ANSYBL-CORE](ANSYBL-CORE.md) for value encodings
(§3), canonical form and signing (§4), hashing (§4.4), feed roots (§5), and the
entry shape (§7). Every signed object below is signed by the CORE §4.2 rule.
Changes since revision 1 are listed in [REVISION-NOTES](REVISION-NOTES.md).

---

## 1. Overview

Ansybl 1.0 defines a feed as one JSON document containing an `items` array. That
shape has a cost that grows with the feed: a reader checking for new content
must retrieve the whole document, and a reader scrolling backward retrieves
content it already holds.

This specification replaces the monolithic document with a **chunked feed**: a
small signed pointer, a sequence of append-only NDJSON chunks, and a manifest.
The properties it establishes:

- **Poll cost is constant.** Checking a feed costs one small conditional request
  regardless of how much the feed contains.
- **Historical content is fetched once, ever.** Sealed chunks are immutable and
  indefinitely cacheable.
- **New content costs its own size.** Byte-range retrieval against the open chunk
  transfers only what the reader lacks.
- **Omission is detectable.** A hash chain runs across the entire feed, so a
  dropped or reordered entry is visible.

Origin load becomes proportional to how much publishers write, not to how many
readers read. This is the property that makes reader count irrelevant to
capacity planning.

### 1.1 Applicability

All Ansybl feed types use this layout: `posts`, `replies`, `likes`, `boosts`,
and `private` (ANSYBL-PM). Implementations MUST NOT retain the monolithic form
for some types and the chunked form for others; uniformity is what allows one
retrieval implementation to serve every type.

This document specifies the layout. The entries of `posts` are defined in
ANSYBL-CORE §7 and of `private` in ANSYBL-PM. The entry formats of `replies`,
`likes`, and `boosts` are reserved and not yet specified (ANSYBL-CORE §6.2).

### 1.2 Single writer

Each feed type has exactly one writer at a time. Two writers appending to the
same feed would fork the chain. A publisher MUST serialize appends to a feed —
for example by holding a lock on its head while appending — and MUST NOT write
the same feed from two devices without such coordination (§14 item 3).

---

## 2. Layout

```
{feed_root}/
  feed.ansybl                    manifest        long TTL
  keys.ansybl                    key bundle      short TTL   (ANSYBL-PM §2)
  posts/
    head.ansybl                  tip pointer     ≤60s TTL
    index.ansybl                 chunk directory medium TTL
    chunk/000000.ansybl          sealed          immutable
    chunk/000001.ansybl          sealed          immutable
    chunk/000002.ansybl          open            ≤60s TTL
  replies/  likes/  boosts/  private/    (identical structure)
```

`{feed_root}` MUST be anchored to the publisher's key fingerprint, not to a
handle: its last path segment is the fingerprint's 64 hex digits without the
`b3:` prefix (ANSYBL-CORE §5). Handles are mutable display attributes and MUST
NOT appear in stable paths.

Chunk numbers are zero-padded decimal, minimum six digits, incrementing from
`000000`. Numbers beyond `999999` use additional digits without repadding
(`1000000`). Numbers MUST NOT be reused.

A feed type exists once its chunk `000000` exists (with at least its header
line) and its head has been published. The manifest's `feeds` lists exactly
the feed types that exist.

---

## 3. Manifest — `feed.ansybl`

Feed-level metadata has no home once entries are lines in chunks. It moves here.

```json
{
  "version": "https://ansybl.org/version/1.1",
  "type": "feed_manifest",
  "fingerprint": "b3:9f2a4c1e...",
  "title": "Field Notes",
  "description": "...",
  "home_page_url": "https://example.com",
  "feed_root": "https://example.com/feeds/9f2a4c1e...",
  "icon": "https://example.com/icon.png",
  "language": "en",
  "author": { "name": "A. Publisher", "url": "https://example.com/about" },
  "feeds": ["posts", "private"],
  "updated_at": "2026-08-14T10:00:00Z",
  "signature": "ed25519:..."
}
```

(`...` marks a value shortened for the page. Real fingerprints have 64 hex
digits, and `feed_root` ends with all 64.)

| Field | Req | Description |
|---|---|---|
| `version` | MUST | `https://ansybl.org/version/1.1` |
| `type` | MUST | `feed_manifest` |
| `fingerprint` | MUST | The identity's fingerprint (ANSYBL-CORE §4.4). MUST equal the key bundle's. |
| `title` | MUST | Feed title, 1–200 characters. |
| `feed_root` | MUST | Absolute `https://` URL of the feed root, without a trailing slash (ANSYBL-CORE §5). |
| `feeds` | MUST | Feed types that exist under this root (§2), from ANSYBL-CORE §6.2. |
| `updated_at` | MUST | When the manifest was last written. |
| `signature` | MUST | ANSYBL-CORE §4.2. |
| `description` | MAY | Up to 500 characters. |
| `home_page_url` | MAY | `https://` URL of the publisher's site. |
| `icon` | MAY | `https://` URL of an image. |
| `language` | MAY | As in 1.0: `en` or `en-US`. |
| `author` | MAY | Display information: `name` (MUST, 1–100 characters), `url`, `avatar`. No key. |
| `moved_to` | MAY | URL of the manifest at a new location; the signed move record (ANSYBL-CORE §9). |
| `lists` | MAY | Names of the publisher's public feed lists, each served at `lists/{name}.ansybl` (ANSYBL-LIST §3.1). |

The manifest MUST be signed by the identity key named in `keys.ansybl`. It
SHOULD be served with `Cache-Control: public, max-age=3600`. It carries no
content and changes rarely.

The 1.0 `author.public_key` field is deprecated. Identity material lives in the
key bundle, which supports multiple keys and validity windows.

---

## 4. Head — `head.ansybl`

The head is the only object a reader must fetch to learn whether anything
changed. It MUST remain small — a few hundred bytes — and MUST NOT contain
entries.

```json
{
  "type": "feed_head",
  "feed": "posts",
  "seq": 2,
  "open_bytes": 11482,
  "open_count": 7,
  "total_count": 1007,
  "tip": "b3:7c1d9a4f...",
  "index_tip": "b3:22e0bb91...",
  "updated_at": "2026-08-14T10:00:00Z",
  "signature": "ed25519:..."
}
```

| Field | Description |
|---|---|
| `type` | `feed_head`. |
| `feed` | The feed type, e.g. `posts` or `private`. MUST match the directory it is served from. |
| `seq` | Number of the currently open chunk. |
| `open_bytes` | Exact byte length of the open chunk: its header line and entry lines, each with its LF. The reader's range offset target. |
| `open_count` | Entry lines in the open chunk, excluding the header line. |
| `total_count` | Entries across the whole feed. Monotonic. |
| `tip` | Line hash (ANSYBL-CORE §4.4) of the feed's last entry, wherever it is. `ZERO_HASH` if the feed has no entries. |
| `index_tip` | Document hash of the current `index.ansybl` (ANSYBL-CORE §4.4). Lets a reader skip fetching an unchanged index. |
| `updated_at` | When the head was last written. |
| `signature` | ANSYBL-CORE §4.2. |

All fields are REQUIRED. The head is signed by the feed's identity key.

Every feed type, `private` included, uses this head. (Revision 1 of ANSYBL-PM
showed a different `private_head`; it is withdrawn.)

The head MUST be served with `Cache-Control: public, max-age=60` or less, and
MUST carry a strong `ETag`.

`seq` and `total_count` MUST be monotonically non-decreasing. A reader observing
either decrease MUST treat the feed as compromised and MUST surface this rather
than silently resynchronizing.

---

## 5. Chunks

A chunk is a UTF-8 NDJSON file: one JSON document per line, each line the RFC
8785 canonical serialization of that document, terminated by a single LF
(`0x0A`). Lines MUST NOT contain unescaped LF. The final line MUST be
LF-terminated. (Examples in this document show lines in canonical form, with
long values shortened to `...`. Multi-line examples show JSON documents, which
are signed and hashed in canonical form whatever their layout on the wire.)

Canonical line bytes for hashing purposes **exclude** the terminating LF.

A chunk consists of:

1. exactly one **header line**, first;
2. zero or more **entry lines**;
3. exactly one **seal line**, last, present only once the chunk is sealed.

### 5.1 Header line

Written once at chunk creation and never modified. Fixing it at creation is what
keeps every subsequent byte offset stable.

```json
{"created_at":"2026-08-10T00:00:00Z","feed":"posts","prev_chunk_tip":"b3:5a10c8...","seq":2,"signature":"ed25519:...","type":"chunk_header"}
```

| Field | Description |
|---|---|
| `type` | `chunk_header`. |
| `feed` | The feed type. |
| `seq` | This chunk's number. |
| `prev_chunk_tip` | The `tip` of the previous chunk's seal: the line hash of the last entry before this chunk. `ZERO_HASH` (ANSYBL-CORE §3.2) for chunk `000000`. |
| `created_at` | When the chunk was created. |
| `signature` | ANSYBL-CORE §4.2. |

### 5.2 Entry lines

Entry content is defined by the feed type. For `posts`, an entry is an Ansybl
1.0 item with two added fields, `guid` and `prev` (ANSYBL-CORE §7.2). It has
the 1.0 item's `id`, `url`, and `date_published`, and no `type`:

```json
{"content_text":"No server required.","date_published":"2026-08-14T10:00:00Z","guid":"01J8XQ...","id":"https://example.com/posts/1","prev":"b3:2f81ac...","signature":"ed25519:...","url":"https://example.com/posts/1"}
```

Control entries, such as tombstones (§9.1), carry a `type` and a `created_at`
instead (ANSYBL-CORE §7.3).

Every entry MUST carry:

- `guid` — unique within the feed, and sortable such that lexical order matches
  publication order (ANSYBL-CORE §3.4).
- `prev` — the line hash of the preceding entry (§6).
- `signature` — Ed25519 by the publisher's identity key over the entry's
  canonical form with `signature` removed (ANSYBL-CORE §4.2). The signature
  covers **every other member, including `guid` and `prev`**.

Entries are appended in publication order, oldest first, within a chunk.

> Note: this reverses Ansybl 1.0, where items are newest-first. Append-only
> storage requires oldest-first. Clients reverse for display; the wire format
> optimizes for append, not for reading order.

### 5.3 Seal line

Appended when the chunk closes. Because it is appended rather than inserted, all
existing byte offsets remain valid.

```json
{"bytes":65391,"count":287,"first_guid":"01J8XA...","first_ts":"2026-08-10T00:00:00Z","last_guid":"01J8XQ...","last_ts":"2026-08-14T09:12:00Z","sealed_at":"2026-08-14T09:12:03Z","seq":2,"signature":"ed25519:...","tip":"b3:7c1d9a...","type":"chunk_seal"}
```

| Field | Description |
|---|---|
| `type` | `chunk_seal`. |
| `seq` | This chunk's number. |
| `count` | Entry lines in the chunk. |
| `bytes` | Chunk length before the seal line (see below). |
| `first_guid`, `last_guid` | guids of the chunk's first and last entries. |
| `first_ts`, `last_ts` | Entry timestamps (ANSYBL-CORE §7.1) of the first and last entries. |
| `tip` | Line hash of the chunk's last entry. |
| `sealed_at` | When the chunk was sealed. |
| `signature` | ANSYBL-CORE §4.2. |

A chunk containing a valid seal line is **sealed**. Sealed chunks MUST NOT be
modified except under hard redaction (§9.2).

`bytes` counts the chunk length up to and including the last entry line's LF —
that is, excluding the seal line itself. This lets a reader that had been range
-fetching the chunk confirm its stored prefix without re-reading.

### 5.4 Sealing rules

The **size** of a chunk is its length in bytes without a seal line: the header
line and every entry line, each with its LF (the quantity `open_bytes` and
`bytes` report).

A publisher MUST seal the open chunk when appending an entry would cause either:

- chunk size to exceed **65536 bytes**, or
- entry count to exceed **500**.

The seal line itself is not counted, so a sealed chunk may be slightly larger
than 65536 bytes on disk.

The triggering entry goes into the new chunk. Publishers MAY seal earlier
(inactivity, key rotation, an explicit boundary). Publishers MUST NOT seal an
empty chunk.

Size-and-count triggering is deliberate. Calendar bucketing produces
multi-megabyte chunks for prolific publishers and near-empty chunks for dormant
ones; both defeat the caching and delta properties. Date-range navigation is
served by the index (§7), which decouples addressing from calendar time.

---

## 6. Hash chain

The chain runs through **entry lines only**. Header and seal lines are signed
but are not links in the chain.

Each entry line's `prev` is the line hash (ANSYBL-CORE §4.4) of the entry line
before it in the same feed, where "before" spans chunk boundaries: the first
entry of chunk *n* chains to the last entry of chunk *n−1*, whose hash also
appears in chunk *n*'s header as `prev_chunk_tip`. The first entry of the whole
feed has `prev` equal to `ZERO_HASH`.

An open chunk with no entries (chunk `000000` before anything is published, or
the chunk opened by an early seal) leaves the chain unchanged: the next entry
chains to the last entry before it.

The chain therefore covers the entire feed history, and the head's `tip` vouches
for it. A reader can detect a dropped, reordered, or altered entry anywhere in
the feed, including one removed by a hosting provider.

Chunks remain independently verifiable **given the previous chunk's tip**, which
is available from the chunk header, the index, or the preceding chunk itself.

Readers MUST verify the chain across every newly retrieved entry and MUST verify
that the last retrieved entry's hash equals the head's `tip`. A mismatch MUST be
surfaced as a possible integrity failure. Readers MUST NOT repair a broken chain
silently.

Readers are not required to verify from genesis. Trust is established on first
fetch of the signed head and extended forward from there (§10.4).

---

## 7. Index — `index.ansybl`

The index is the chunk directory. It makes historical navigation possible
without the layout depending on calendar time, and it lets a reader jump
directly to a date, a guid, or the beginning.

```json
{
  "type": "chunk_index",
  "feed": "posts",
  "chunks": [
    {"seq":0,"count":291,"bytes":65210,"first_ts":"2026-01-02T...","last_ts":"2026-04-11T...","first_guid":"01J...","last_guid":"01J...","tip":"b3:..."},
    {"seq":1,"count":284,"bytes":65488,"first_ts":"2026-04-11T...","last_ts":"2026-08-10T...","first_guid":"01J...","last_guid":"01J...","tip":"b3:..."}
  ],
  "updated_at": "2026-08-14T09:12:03Z",
  "signature": "ed25519:..."
}
```

| Field | Description |
|---|---|
| `type` | `chunk_index`. |
| `feed` | The feed type. |
| `chunks` | One record per sealed chunk, oldest first, copying that chunk's seal: `seq`, `count`, `bytes`, `first_ts`, `last_ts`, `first_guid`, `last_guid`, `tip`. Empty until the first seal. |
| `rewrites` | Present only after a hard redaction: the signed rewrite records of §9.2. |
| `updated_at` | When the index was last written. |
| `signature` | ANSYBL-CORE §4.2. |

The index lists sealed chunks only; the open chunk is described by the head.
The index exists from the moment the feed does, with an empty `chunks` array,
so that `index_tip` always names a real document. It is rewritten at each seal —
an infrequent event — and SHOULD be served with
`Cache-Control: public, max-age=600`.

A reader holding `index_tip` from the head MAY skip fetching the index entirely
when it matches its cached copy.

At roughly 200 bytes per sealed chunk, and a few hundred entries per chunk, a
feed of 500,000 entries has an index of a few hundred KB. Publishers whose index exceeds 1 MB SHOULD shard it into
`index/{range}.ansybl` with a top-level directory; this is expected to be rare
and is not further specified in this version.

---

## 8. Compression and byte ranges

Byte ranges address the **encoded** representation. If an origin or CDN applies
`Content-Encoding: gzip` or `br`, a stored offset computed against identity
bytes does not correspond to the compressed representation, and a naive range
request splices corrupt data.

Therefore:

- Publishers and hosts MUST serve chunk objects with `Content-Encoding: identity`
  when a `Range` header is present.
- Readers MUST send `Accept-Encoding: identity` on range requests.
- Readers MUST NOT send `If-Range` when fetching appended bytes of the open
  chunk. Every append changes the chunk's `ETag`, so `If-Range` with a stored
  `ETag` would turn every delta into a full fetch. Continuity is checked by the
  chain instead (§8.1).
- `head.ansybl`, `index.ansybl`, and `feed.ansybl` are always fetched whole and
  SHOULD be compressed normally.

### 8.1 Checking an appended range

A reader holding the first `stored_offset` bytes of the open chunk, whose last
entry had line hash `stored_tip`, requests `Range: bytes={stored_offset}-` and:

1. On **206**, parses the returned bytes as complete lines. The first entry line
   MUST have `prev` equal to `stored_tip`; if it does not, the stored prefix is
   no longer valid (see §9.2), and the reader MUST fetch the chunk whole and
   verify it from the header.
2. On **200** (the host ignored the range), discards its stored prefix and
   verifies the whole chunk from the header.
3. On **416**, the copy served is shorter than what the reader already holds:
   either a stale cache or a rewrite. If the index records a rewrite (§9.2)
   covering this chunk, the reader proceeds as in step 1's failure case;
   otherwise it treats the response as a stale cache and retries later.

Hosts and caches may briefly serve an open chunk older than the head that
pointed to it, because both have short but separate TTLs. If the chunk the
reader receives ends **before** `head.open_bytes`, and every line it holds
verifies, the reader MUST treat this as a stale cache and retry later, not as
an integrity failure. If it ends **after** `head.open_bytes`, the reader checks
`head.tip` against the line ending at `head.open_bytes`; it MAY keep later
complete lines, which are signed and chained, and confirm them against the
next head.

### 8.2 Delta threshold

Uncompressed range retrieval is not always cheaper than compressed full
retrieval. NDJSON typically compresses around 4×, so for a small open chunk a
compressed full fetch can transfer fewer bytes than an uncompressed delta.

Readers SHOULD apply a threshold: request a range only when the expected delta
is smaller than the estimated compressed size of the whole open chunk. A
reasonable default is to range-fetch when `open_bytes` exceeds **16384** and the
delta is under half of `open_bytes`, and to fetch whole otherwise.

This threshold is a performance heuristic, not a conformance requirement.
Implementations SHOULD measure against real traffic and tune.

---

## 9. Redaction

Two mechanisms, with materially different guarantees. Implementations MUST
present the difference accurately.

### 9.1 Soft redaction (tombstone)

The publisher appends a signed tombstone to the open chunk:

```json
{"created_at":"...","guid":"01J8XS...","prev":"b3:...","signature":"ed25519:...","target":"01J8XQ...","type":"redaction"}
```

`target` is the guid of an earlier entry in the same feed. A tombstone MAY
carry `reason`, a short human-readable string.

The chain remains intact. Readers MUST suppress display of the target entry and
SHOULD delete their local copy. Readers MUST NOT treat a tombstone as evidence
of tampering.

What soft redaction does **not** do: the original line remains present in its
sealed chunk and remains retrievable by anyone who fetches that chunk directly.
A tombstone is a request honored by conforming clients, not an erasure.
Interfaces MUST NOT describe it as deletion.

Soft redaction is the RECOMMENDED default. It preserves the immutability of
sealed chunks, and therefore the caching and integrity properties the whole
layout depends on.

### 9.2 Hard redaction (chunk rewrite)

Where content must actually be removed from the origin, the publisher MAY
rewrite the containing chunk: replace the line with a placeholder, recompute
`prev` for all subsequent lines in that chunk and every later chunk, and
re-sign them, along with the affected headers and seals, the index, and the head.

The removed line is replaced, not deleted, so that every count (`count`,
`open_count`, `total_count`) and every guid stays as it was and the
monotonicity rules of §4 still hold. The placeholder keeps the removed entry's
guid:

```json
{"created_at":"2026-09-01T12:00:00Z","guid":"01J8XQ...","prev":"b3:...","signature":"ed25519:...","type":"redacted"}
```

`created_at` is the time of the rewrite. Readers MUST display a `redacted`
entry as removed content, never as tampering.

This is expensive and disruptive by design:

- Every downstream chunk's chain changes, so all must be rewritten and re-signed.
- Cached copies at edges and in readers remain valid until TTL expiry and may
  retain the removed content indefinitely.
- Readers holding the old chain will observe a mismatch.

Publishers performing hard redaction MUST add a rewrite record to the index's
`rewrites` array, so readers can distinguish an intentional rewrite from an
attack. The record is signed as part of the index:

```json
{"from_seq":3,"guids":["01J8XQ..."],"rewritten_at":"2026-09-01T12:00:00Z"}
```

| Field | Description |
|---|---|
| `from_seq` | The first chunk rewritten. Every later chunk was rewritten too. |
| `guids` | The guids whose lines were replaced by `redacted` placeholders. |
| `rewritten_at` | When the rewrite was published. |

Records are never removed from `rewrites`. Because a rewrite changes the index,
it changes the head's `index_tip`, which tells every polling reader to fetch the
index.

A reader that holds lines from chunk `from_seq` or later, verified before
`rewritten_at`, MUST discard them and fetch those chunks again, then verify
them as on first fetch. Readers encountering a chain divergence without a
corresponding signed rewrite record MUST treat it as an integrity failure.

Implementations MUST NOT present hard redaction as guaranteed erasure either.
Content already retrieved cannot be recalled.

---

## 10. Retrieval

### 10.1 First fetch

1. Fetch `feed.ansybl` and `keys.ansybl`; verify the bundle signature, check the
   fingerprint as in ANSYBL-CORE §5, verify the manifest signature, and record
   the identity key. If the manifest has `moved_to`, follow ANSYBL-CORE §9.
2. Fetch `head.ansybl`; verify its signature, and that its `feed` matches the
   directory.
3. Fetch `index.ansybl` if history is wanted.
4. Fetch the open chunk whole; verify the header signature, every entry
   signature, the chain, and that the final hash equals `head.tip`.
5. Store: `seq`, `open_bytes`, `ETag`, `tip`, and the set of verified guids.

### 10.2 Incremental fetch

1. `GET head.ansybl` with `If-None-Match`. On **304**, stop. This is the common
   case and costs roughly 200 bytes. Otherwise verify the head, and if its
   `index_tip` differs from the stored one, fetch the index and apply any new
   rewrite records (§9.2) before continuing.
2. If `head.seq` equals the stored seq and `head.open_bytes` is greater than the
   stored offset, fetch `Range: bytes={stored_offset}-` on the open chunk per
   §8 and §8.1.
3. If `head.seq` is greater than the stored seq: fetch the remainder of the
   previously open chunk (now sealed, including its seal line), verify the seal,
   then fetch each intervening sealed chunk whole, then the new open chunk.
4. Verify signatures and the chain across all newly retrieved lines; confirm the
   final hash equals `head.tip`.
5. Update stored offset, ETag, and tip.

Readers MUST NOT re-fetch or re-verify sealed chunks already verified.

### 10.3 Historical navigation

To reach a date or guid, consult the index, select the chunk whose
`first_ts`/`last_ts` or guid range contains the target, and fetch that chunk
whole. Sealed chunks are immutable, so this fetch happens once per reader per
chunk, ever.

### 10.4 Verification depth

Trust is established on first fetch of the signed head and extended forward.
Readers MUST verify every entry they retrieve and MUST verify chain continuity
across the range they hold. Readers are NOT required to retrieve history solely
in order to verify current content.

A reader that later fetches older chunks MUST verify that each chunk's
`prev_chunk_tip` matches the preceding chunk's tip, linking retrieved history to
already-trusted content.

### 10.5 Polling and aggregation

Readers SHOULD apply per-feed adaptive backoff based on observed publication
rate, resetting on any change.

Readers MAY use a digest or changelog service to identify changed feeds in one
request rather than polling each. Such services are untrusted: they can omit
updates but cannot forge them, because every entry is verified against the
publisher's key. Readers MUST fall back to direct polling when a digest is
unavailable, and MUST NOT treat digest silence as evidence that nothing changed.

---

## 11. Caching

| Object | Cache-Control | Mutable |
|---|---|---|
| `feed.ansybl` | `public, max-age=3600` | Rarely |
| `keys.ansybl` | `public, max-age=300` | Rarely |
| `head.ansybl` | `public, max-age=60` | Constantly |
| `index.ansybl` | `public, max-age=600` | At each seal |
| Open chunk | `public, max-age=60` | Appends |
| Sealed chunk | `public, max-age=31536000, immutable` | Never |

All objects MUST carry strong `ETag` values. Hosts MUST support `Range` and
`If-Range` on chunk objects.

Sealed chunks are the reason origin load decouples from reader count: each is
fetched from origin once per cache node and served from the edge thereafter.

---

## 12. Migration from Ansybl 1.0

A publisher migrating a monolithic `posts.ansybl`:

1. Sort all items oldest-first.
2. Emit chunks per §5.4, computing `prev` for each line and sealing on the size
   or count trigger.
3. Leave the final chunk open.
4. Write `index.ansybl`, `head.ansybl`, `feed.ansybl`, and `keys.ansybl` with
   `identity` equal to the former `author.public_key`, so the identity — and
   therefore the fingerprint — carries over.
5. Retain the 1.0 document at its original URL for a transition period,
   regenerated from the newest entries. A publisher that knows no reader
   depends on the 1.0 URL MAY skip the transition period.

Each migrated item becomes an entry by adding a `guid` and a `prev` and
**re-signing the whole entry** with the same identity key (ANSYBL-CORE §4.2).
The 1.0 item signature cannot be carried over: it covers only a selection of
the item's fields (ANSYBL-CORE Appendix A.2), while a 1.1 entry signature
covers every member, including `guid` and `prev`. Because the key is unchanged,
a reader that trusted the 1.0 feed's key trusts the migrated entries.
Publishers MUST NOT re-sign migrated content under a different key, and MUST
NOT change a migrated item's `id`, `url`, or content while migrating.

Migrated entries need guids in publication order. A ULID whose time part is
the item's `date_published` serves; items with the same `date_published` are
ordered as they were in the 1.0 feed, oldest first.

Readers encountering a 1.0 monolithic feed with no `head.ansybl` SHOULD fall
back to whole-document retrieval.

---

## 13. Conformance

A conforming **publisher** MUST:

- Anchor feed paths to key fingerprint, not handle.
- Allow only one writer per feed at a time (§1.2).
- Serve `feed.ansybl`, `keys.ansybl`, and per-type `head.ansybl`,
  `index.ansybl`, and chunks.
- Write chunks as canonical NDJSON, oldest-first, with a fixed header line.
- Maintain the hash chain across chunk boundaries.
- Seal per §5.4 and never modify a sealed chunk except under §9.2.
- Serve the caching and `Range` semantics of §8 and §11.
- Sign the manifest, head, index, chunk headers, seals, and every entry, by
  the ANSYBL-CORE §4.2 rule.
- Replace, never delete, a hard-redacted line, and record the rewrite in the
  index (§9.2).

A conforming **reader** MUST:

- Verify the key bundle, then the head, before trusting any entry.
- Verify every retrieved entry signature and the chain across retrieved lines.
- Confirm the final retrieved hash equals `head.tip`.
- Surface chain breaks, `seq` regression, and `total_count` regression as
  integrity failures rather than resynchronizing silently.
- Honor tombstones and never present them as tampering.
- Follow moves and identity rotations only as ANSYBL-CORE §9 allows, and
  surface rotations to the user.
- Send `Accept-Encoding: identity` on range requests, and check an appended
  range against the stored tip (§8.1) rather than with `If-Range`.
- Treat an open chunk shorter than `head.open_bytes` as a stale cache, not an
  integrity failure (§8.1).
- Avoid re-fetching or re-verifying sealed chunks already verified.

A conforming reader MUST NOT:

- Present soft redaction as erasure (§9.1), or hard redaction as guaranteed
  erasure (§9.2).
- Treat a digest service as authoritative for absence (§10.5).

---

## 14. Open problems

1. **Index sharding.** Specified as SHOULD above 1 MB but not defined. Needs a
   directory format before any publisher reaches that scale.
2. **Delta threshold tuning.** §8.2 defaults are estimates, not measurements.
3. **Concurrent writers.** A single publisher writing from two devices can
   produce a forked chain. §1.2 now states the single-writer constraint;
   a compare-and-swap on the head, which would let several devices write
   safely, is not yet specified.
4. **Chunk size versus padding.** ANSYBL-PM pads envelopes for privacy, which
   interacts with the 64 KB seal trigger; private chunks will seal on fewer
   entries. Whether private feeds want a different trigger is unmeasured.
5. **Backfill discovery.** A reader joining a feed with 10,000 chunks has no
   guidance on how much history to retrieve eagerly.

---

## Appendix A: Cost

500 followed feeds, 20 refreshes per day, each feed publishing once daily.
Actual new content is roughly 400 KB per day.

| Stage | Requests/day | Bytes/day |
|---|---|---|
| 1.0 monolithic, full refetch | 10,000 | ~160 MB |
| + conditional GET | 10,000 | ~11 MB |
| + head/chunk split | 10,000 | ~2.4 MB |
| + range deltas | 10,000 | ~900 KB |
| + digest or changelog | ~20 | ~500 KB |

Origin cost is unaffected by the number of readers. A sealed chunk is retrieved
from origin once per cache node and served from the edge indefinitely; the head
is a single small object revalidated at its TTL. Origin bandwidth scales with
publication volume.

---

## Appendix B: Changes to Ansybl 1.0

| Change | Type | Section |
|---|---|---|
| `feed.ansybl` manifest | Addition | §3 |
| `items` array replaced by NDJSON chunks | Breaking | §5 |
| Entry order reversed to oldest-first | Breaking | §5.2 |
| `prev` hash chain field on entries | Addition | §6 |
| `head.ansybl` and `index.ansybl` | Addition | §4, §7 |
| Feed paths anchored to fingerprint | Breaking | §2 |
| `author.public_key` deprecated for key bundle | Breaking | §3 |
| Entries signed whole, including `guid` and `prev`; migrated items re-signed with the same key | Breaking | §5.2, §12 |
| Tombstone redaction | Addition | §9.1 |
| Hard redaction placeholder and rewrite records | Addition | §9.2 |
| Signed move record (`moved_to` in the manifest, `moved` entry) | Addition | §3, ANSYBL-CORE §9 |
| Feed lists named in the manifest (`lists`) | Addition | §3, ANSYBL-LIST |
