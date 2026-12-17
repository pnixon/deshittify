# Implementing Ansybl 1.1

A practical path through the specifications for a first implementation of a
public feed: what to build, in what order, and how to test each piece. The
rules themselves are in [ANSYBL-CORE](ANSYBL-CORE.md), [ANSYBL-CHUNK](ANSYBL-CHUNK.md),
and [ANSYBL-PM §2](ANSYBL-PM.md#2-key-bundles); this guide links to them and
does not replace them.

Encrypted content (the rest of ANSYBL-PM) is not covered here.

---

## 1. Building blocks

Build and test these four first. Everything else is bookkeeping on top of them.

| Block | Rule | Test against |
|---|---|---|
| RFC 8785 canonical JSON | CORE §4.1 | `canonicalization` in [`examples/1.1/test-vectors.json`](../examples/1.1/test-vectors.json) |
| Ed25519 sign and verify, raw 32-byte keys | CORE §3.1, §4.2 | `identity` and `first_entry` in the test vectors (the key is RFC 8032's TEST 1) |
| BLAKE3-256, written `b3:` + lowercase hex | CORE §4.4 | `blake3` in the test vectors |
| Strict base64 | CORE §3.1 | Reject `ed25519:` values without `=` padding, or with the wrong length |

Two functions do most of the work:

```
sign(object, key):
    bytes = canonical(object without "signature")
    return object + { "signature": "ed25519:" + base64(Ed25519(key, bytes)) }

line_hash(object):          # also the document hash, e.g. index_tip
    return "b3:" + hex(BLAKE3(canonical(object)))   # signature included
```

Check your `sign` against `first_entry` in the test vectors: `signing_input`
is the exact string that is signed, and `signature` is the result. Ed25519 is
deterministic, so you must get the same bytes.

---

## 2. Publishing

### 2.1 Once, at the start

1. Generate an Ed25519 identity on the publisher's device (PM §12.1).
2. `fingerprint = "b3:" + hex(BLAKE3(raw 32-byte public key))`.
3. Choose a feed root ending in the fingerprint's 64 hex digits, without `b3:`:
   `https://example.com/feeds/6c3104…0062` (CORE §5).
4. Write `keys.ansybl`, signed (PM §2.3). A public-only publisher leaves out
   `kem_keys`; they are needed only for a `private` feed or a drop.
5. Create the `posts` feed:
   - `posts/chunk/000000.ansybl` with one line, the header, whose
     `prev_chunk_tip` is `ZERO_HASH` (CHUNK §5.1);
   - `posts/index.ansybl` with `"chunks": []` (CHUNK §7);
   - `posts/head.ansybl` with `seq` 0, `open_count` 0, `total_count` 0,
     `tip` `ZERO_HASH`, and `open_bytes` the length of the header line plus
     its LF (CHUNK §4).
6. Write `feed.ansybl`, with `"feeds": ["posts"]` (CHUNK §3).

### 2.2 Each time something is published

Hold one lock per feed for all of this (CHUNK §1.2).

```
entry = item + { guid: new ULID, prev: head.tip }       # CORE §3.4, §7.2
entry = sign(entry, identity)
line  = canonical(entry) + "\n"

if open chunk has entries and
   (open_bytes + len(line) > 65536 or open_count + 1 > 500):
    seal the open chunk (2.3), then open chunk seq+1 whose header has
    prev_chunk_tip = head.tip

append line to the open chunk
head.tip = line_hash(entry); open_bytes += len(line); open_count += 1; total_count += 1
re-sign and write the head
```

A content item keeps all its 1.0 members (`id`, `url`, `date_published`,
content) and gains `guid` and `prev`; it has no `type`. Leave out
`interactions` (CORE §7.2).

To withdraw an entry, append a tombstone the same way:
`{"guid": …, "type": "redaction", "target": "<guid>", "created_at": …}`
(CHUNK §9.1). Never call it deletion in an interface.

### 2.3 Sealing

Append a seal line to the open chunk: `count`, `bytes` (the chunk's length
before the seal line), first and last guids and timestamps, and `tip`, signed
(CHUNK §5.3). Add the same summary to `index.ansybl`, re-sign it, and set the
head's `index_tip` to its document hash.

### 2.4 Serving

| Object | `Cache-Control` | Notes |
|---|---|---|
| `feed.ansybl` | `public, max-age=3600` | |
| `keys.ansybl` | `public, max-age=300` | |
| `head.ansybl` | `public, max-age=60` | Strong `ETag` |
| `index.ansybl` | `public, max-age=600` | |
| Open chunk | `public, max-age=60` | `Range` support; no compression on range responses |
| Sealed chunk | `public, max-age=31536000, immutable` | |

On every page that should advertise the feed:
`<link rel="alternate" type="application/ansybl+json" href="{feed_root}/feed.ansybl">`
(CORE §8).

### 2.5 Moving from 1.0

Sort the 1.0 items oldest first, give each a guid in that order, and append
them as above, **re-signing each whole entry with the same key** (CHUNK §12).
Do not copy the 1.0 item signatures across: they cover a different set of
fields (CORE A.2) and do not cover `guid` or `prev`.

---

## 3. Reading

### 3.1 First fetch (CHUNK §10.1)

1. Fetch `keys.ansybl`. Verify its signature with its own `identity`. Compute
   the fingerprint and check it against the bundle, the manifest, and the last
   segment of the feed root.
2. Fetch and verify `feed.ansybl`.
3. For each feed type you want: fetch and verify `head.ansybl`, then the open
   chunk (`chunk/{head.seq}`), and check:
   - the header's signature, `feed`, and `seq`;
   - for each entry: its signature, and that `prev` equals the hash of the entry
     before it (for the first entry in the chunk, the header's
     `prev_chunk_tip`);
   - that the last entry's hash equals `head.tip`.
4. Store the head's `seq`, `ETag`, and `tip`, the chunk's length, and the guids
   you have.

### 3.2 Polling (CHUNK §10.2)

`GET head.ansybl` with `If-None-Match`. A 304 ends the poll. Otherwise:

- **Same `seq`, more bytes**: `GET` the open chunk with
  `Range: bytes={stored length}-` and `Accept-Encoding: identity`, and **no
  `If-Range`**. The first new entry's `prev` must equal your stored tip
  (CHUNK §8.1).
- **Higher `seq`**: fetch the rest of the chunk you had open (it now ends with
  a seal), every chunk after it, and the new open chunk.
- **Changed `index_tip`**: fetch the index and check `rewrites` (CHUNK §9.2).

### 3.3 Lists and aggregators

To subscribe to a feed list ([ANSYBL-LIST](ANSYBL-LIST.md)): verify the list
with the key bundle at its `publisher`, then subscribe to each source as above,
also confirming that each source's fingerprint is the one the list gives.
Merge entries by timestamp, attribute each to its own source, and re-fetch the
list at least daily.

### 3.4 What to show the user

| Event | Meaning | Show as |
|---|---|---|
| Chain break, `prev` mismatch, `tip` mismatch with no rewrite record | Tampering or a broken publisher | Integrity failure; do not repair silently |
| `seq` or `total_count` went down | Rollback | Integrity failure |
| Open chunk shorter than `head.open_bytes` | Stale cache | Nothing; retry later |
| `redaction` tombstone | Publisher withdrew an entry | Hide it; never "deleted" |
| `redacted` placeholder | Content removed by a rewrite | Removed content |
| Bad base64 or wrong key length | Malformed feed | Malformed, not "bad signature" |
| `moved` entry, `moved_to`, `superseded_by` | Move or rotation | Follow it as CORE §9 allows; tell the user, rotation especially |
| List source whose fingerprint doesn't match | Host serving someone else's feed | Skip that source; report it |

---

## 4. Checking your implementation

From `schema/`, after `npm install`:

```bash
node v1.1/check.js path/to/feeds/<fingerprint hex>      # a local copy
node v1.1/check.js https://example.com/feeds/<hex>      # a live feed
```

The checker verifies the key bundle and fingerprint, every signature, the
chain across chunks, seals against the index, the head's counts and tip,
canonical form of every line, and every object against
[`schema/ansybl-1.1.schema.json`](../schema/ansybl-1.1.schema.json). It is
written to be read: [`schema/v1.1/ansybl11.js`](../schema/v1.1/ansybl11.js).

To validate one object with the schema, use its definition:
`https://ansybl.org/schema/1.1#/definitions/feed_head`, `…/posts_entry`, and so
on.

### 4.1 Common mistakes

These all appeared in earlier drafts or in early implementations:

- Signing a selection of fields, as 1.0 did, instead of the whole entry.
- Carrying a key as SPKI/DER base64 (`MCowBQYDK2Vw…`) instead of the raw 32 bytes.
- Putting `b3:` in the URL path.
- Sending `If-Range` on open-chunk range requests.
- Writing entries newest first (1.1 is oldest first; reverse for display).
- Putting `interactions` counts in an entry, where they can never change.
- Hashing a line with its trailing LF, or the pretty-printed form of a document.
- Giving a content item a `type`, or a control entry no `type`.
