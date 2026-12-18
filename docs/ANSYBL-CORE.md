# Ansybl Core

**Specification ANSYBL-CORE, version 1.1-draft**
Status: Draft for review · Target: Ansybl 1.1

The key words MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD NOT,
RECOMMENDED, MAY, and OPTIONAL are to be interpreted as described in RFC 2119.

This document holds the rules that every other Ansybl 1.1 document relies on:
how values are encoded, how JSON is canonicalized, what is signed and hashed,
how identities and feed locations are named, and what an entry looks like. The
other specifications refer here rather than restating these rules. Where they
appear to disagree with this document, this document governs.

---

## 1. Document map

| Document | Defines | Read it if you are building |
|---|---|---|
| **ANSYBL-CORE** (this) | Encodings, canonical JSON, signatures, hashes, identity, entry shape, type registry, discovery, moving | Anything |
| [ANSYBL-CHUNK](ANSYBL-CHUNK.md) | Feed layout: manifest, head, chunks, index, hash chain, sealing, redaction, retrieval, caching | A publisher or a reader |
| [ANSYBL-PM](ANSYBL-PM.md) | Key bundles, sealed envelopes, private feeds, channels, restricted audiences, cold contact | Key bundles (everyone), or encrypted content |
| [ANSYBL-LIST](ANSYBL-LIST.md) | Feed lists: follows, curated collections, aggregators | Follow lists or an aggregator |
| [Implementer's guide](IMPLEMENTING.md) | Step-by-step checklists and a worked example | Your first implementation |
| [`schema/ansybl-1.1.schema.json`](../schema/ansybl-1.1.schema.json) | JSON Schema for every 1.1 object | A validator |
| [`examples/1.1/`](../examples/1.1/) | A complete signed example feed with test vectors | Tests |
| [Revision notes](REVISION-NOTES.md) | What changed between drafts, and what is still open | Code written against an earlier draft |
| [Whitepaper](whitepaper.html) | Motivation and design rationale (informative) | Nothing; read it for the why |

The whitepaper is informative. Where it summarizes a rule, the specification
documents govern.

**Minimum for a public feed:** this document, ANSYBL-CHUNK, and ANSYBL-PM §2
(key bundles). Everything else in ANSYBL-PM is needed only for encrypted content.

---

## 2. JSON

Every Ansybl 1.1 document is a JSON object (RFC 8259) encoded as UTF-8, and
MUST also be valid I-JSON (RFC 7493): no duplicate member names, no lone
surrogates in strings, and numbers representable as IEEE 754 doubles.

Signed documents SHOULD contain only integers as numbers. Every number defined
by the Ansybl specifications is an integer.

Members whose names begin with `_` are **extensions**. Publishers MAY add them to
any object; readers MUST ignore extensions they do not understand and MUST NOT
reject a document because of one. Extensions are covered by the signature like
any other member (§4).

Members not defined by a specification and not beginning with `_` MUST NOT be
added. Readers SHOULD report them as malformed rather than ignore them, so that
typos are caught.

---

## 3. Encodings

### 3.1 Prefixed values

Keys, signatures, and hashes are strings carrying an algorithm prefix, so a
value always says what it is.

| Value | Format | Example |
|---|---|---|
| Ed25519 public key | `ed25519:` + base64 of the **raw 32-byte** key | `ed25519:11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=` |
| Ed25519 signature | `ed25519:` + base64 of the 64-byte signature | `ed25519:` + 88 characters |
| X25519 public key | `x25519:` + base64 of the **raw 32-byte** key | `x25519:` + 44 characters |
| BLAKE3-256 hash | `b3:` + 64 **lowercase hex** digits | `b3:af1349b9f5f9a1a6…` |

"base64" in Ansybl always means the standard alphabet with `=` padding
(RFC 4648 §4), never base64url, never unpadded. Keys are never wrapped in DER,
SPKI, PEM, or JWK: an Ed25519 key value always decodes to exactly 32 bytes.
Readers MUST reject a value that decodes to the wrong length, or that is not
canonical base64, as **malformed**, and MUST report that differently from a
signature that fails to verify.

Unprefixed binary fields in ANSYBL-PM (`wk`, `wn`, `n`, `ct`, and similar) are
plain base64 with the same rules.

### 3.2 The zero hash

`ZERO_HASH` is `b3:` followed by 64 `0` characters. It stands for "nothing
precedes this" wherever a hash is required: the `prev` of a feed's first entry,
the `prev_chunk_tip` of chunk 0, and the `tip` of an empty feed.

### 3.3 Timestamps

Timestamps in 1.1 documents are RFC 3339 date-times in UTC with a `Z` suffix,
for example `2026-08-14T10:00:00Z`. Fractional seconds MAY be included.

The 1.0 item fields `date_published` and `date_modified` keep their 1.0 rule:
any RFC 3339 date-time, with any offset.

### 3.4 guids

Every entry has a `guid` (ANSYBL-CHUNK §5.2). A guid:

- MUST be unique within its feed (one feed type of one identity);
- MUST be greater, comparing as byte strings, than every guid before it in the
  same feed, so that lexical order is publication order;
- MUST consist of 1 to 64 characters from `0-9`, `A-Z`, `a-z`, `_`, `-`.

A ULID (26 characters of Crockford base32, upper case) satisfies all three and
is RECOMMENDED. When several entries are written in the same millisecond, the
ULID "monotonic" rule (increment the random part) keeps them ordered.

---

## 4. Canonical form and signatures

### 4.1 Canonical form

The canonical form of a JSON value is its serialization under the JSON
Canonicalization Scheme, **RFC 8785**: object members sorted by the UTF-16 code
units of their names, no insignificant whitespace, strings and numbers
serialized as ECMAScript's `JSON.stringify` does. The **canonical bytes** are
the UTF-8 encoding of the canonical form.

Implementations MUST use a canonicalizer that conforms to RFC 8785, including
its rejection of lone surrogates. The 1.0 reference canonicalizer
(`schema/canonicalizer.js`) does not conform in two edge cases (Appendix A.3);
a 1.1 implementation MUST NOT copy it.

### 4.2 Signing

There is **one signing rule** for every signed object in Ansybl 1.1 — manifests,
key bundles, heads, indexes, chunk headers, seals, and every entry:

1. Take the object exactly as it is published, with every member, including
   extensions, `guid`, and `prev`.
2. Remove the `signature` member.
3. Compute the canonical bytes (§4.1).
4. Sign them with Ed25519 (RFC 8032, pure Ed25519, no context, no prehash).
5. Set `signature` to `ed25519:` + base64 of the 64-byte signature.

To verify, a reader performs steps 1 to 3 on the object it received and checks
the signature over the result.

Nothing is excluded from a 1.1 signature except `signature` itself. (This is a
deliberate change from 1.0, which signed a selection of an item's fields;
see Appendix A.2.)

### 4.3 Which key signs

Every object in a feed is signed by the **identity key** named in that feed's
key bundle (ANSYBL-PM §2), including the key bundle itself.

An entry's own `author` member, if any, is display information. It does not
change which key the entry is verified against, and its `public_key`, if
present, MUST be ignored for verification.

The only object that is not signed by the feed's identity key is a drop-mode
envelope (ANSYBL-PM §4.1), which carries no outer signature at all.

### 4.4 Hashes

All hashes are BLAKE3 with a 256-bit output, written as in §3.1.

| Name | Input |
|---|---|
| **Fingerprint** of an identity | The raw 32 bytes of the Ed25519 identity public key |
| **Line hash** of a chunk line | The canonical bytes of the line, including its `signature`, excluding the terminating LF |
| **Document hash** (e.g. `index_tip`) | The canonical bytes of the whole document, including its `signature` |

A line in a chunk is always written in canonical form (ANSYBL-CHUNK §5), so its
line hash is also the hash of the bytes as stored.

---

## 5. Identity and feed location

An identity is an Ed25519 key pair. Its **fingerprint** (§4.4) is its stable
name: `b3:` + 64 hex digits.

A publisher's documents live under a **feed root**, a URL that MUST end with a
path segment equal to the fingerprint's 64 hex digits, **without** the `b3:`
prefix (a colon is legal in a URL path but not in many file systems and object
stores):

```
https://example.com/feeds/9f2a4c1e…64 hex digits…/
```

Handles and display names MUST NOT appear in the feed root (ANSYBL-CHUNK §2).

Readers MUST NOT take a fingerprint from a URL on trust. On first fetch they
MUST compute the fingerprint from the key bundle's `identity`, and confirm that
it equals the bundle's `fingerprint`, the manifest's `fingerprint`, and the last
segment of the feed root they fetched.

### 5.1 Files under a feed root

```
{feed_root}/feed.ansybl              manifest           ANSYBL-CHUNK §3
{feed_root}/keys.ansybl              key bundle         ANSYBL-PM §2
{feed_root}/{type}/head.ansybl       head               ANSYBL-CHUNK §4
{feed_root}/{type}/index.ansybl      index              ANSYBL-CHUNK §7
{feed_root}/{type}/chunk/{seq}.ansybl  chunk            ANSYBL-CHUNK §5
{feed_root}/lists/{name}.ansybl      feed list          ANSYBL-LIST §3
```

`{type}` is a feed type from §6.2. `{seq}` is the chunk number, decimal,
zero-padded to at least six digits.

---

## 6. Type registry

### 6.1 Object types

Every 1.1 object has a `type` member naming what it is, except content items,
which keep the 1.0 item shape and have no `type` (§7.2).

| `type` | Where | Defined in |
|---|---|---|
| `feed_manifest` | `feed.ansybl` | ANSYBL-CHUNK §3 |
| `key_bundle` | `keys.ansybl` | ANSYBL-PM §2.3 |
| `feed_head` | `{type}/head.ansybl` | ANSYBL-CHUNK §4 |
| `chunk_index` | `{type}/index.ansybl` | ANSYBL-CHUNK §7 |
| `chunk_header` | First line of a chunk | ANSYBL-CHUNK §5.1 |
| `chunk_seal` | Last line of a sealed chunk | ANSYBL-CHUNK §5.3 |
| `feed_list` | `lists/{name}.ansybl`, or an unlisted address | ANSYBL-LIST §2 |
| *(none)* | Entry: a content item | §7.2 |
| `redaction` | Entry: soft redaction (tombstone) | ANSYBL-CHUNK §9.1 |
| `redacted` | Entry: the placeholder left by a hard redaction | ANSYBL-CHUNK §9.2 |
| `moved` | Entry: the feed has moved or its identity has rotated | §9.1 |
| `envelope` | Entry in `private`: sealed envelope | ANSYBL-PM §4 |
| `channel_message` | Entry in `private`: channel message | ANSYBL-PM §7.2 |
| `channel_rekey` | Entry in `private`: key tree rekey | ANSYBL-PM §7.3.6 |

A reader that meets an entry whose `type` it does not know MUST verify its
signature and chain position as usual, and then skip it for display. Unknown
entry types MUST NOT break the chain or the reader.

### 6.2 Feed types

| Feed type | Entries | Status |
|---|---|---|
| `posts` | Content items, `redaction`, `redacted`, `moved` | Specified |
| `private` | `envelope`, `channel_message`, `channel_rekey`, `redaction`, `redacted`, `moved` | Specified (ANSYBL-PM §6) |
| `replies` | — | Reserved; entry format not yet specified |
| `likes` | — | Reserved; entry format not yet specified |
| `boosts` | — | Reserved; entry format not yet specified |

Encrypted entries appear only in `private`. Public entries never appear in
`private`, and encrypted entries never appear in `posts`.

A publisher MUST NOT publish a feed type whose entry format is not yet
specified. Until `replies` is specified, a public reply is a content item in
`posts` with `in_reply_to` set, as in 1.0.

### 6.3 Lists and reserved file names

Feed lists, including a publisher's follow list at `lists/follows.ansybl`, are
defined by [ANSYBL-LIST](ANSYBL-LIST.md).

`blocks.ansybl`, named by the whitepaper, is reserved and not yet specified.
Implementations MUST NOT publish a file with that name until it is.

---

## 7. Entries

An **entry** is one line of a chunk that is neither the header nor the seal.

### 7.1 Members every entry has

| Member | Rule |
|---|---|
| `guid` | §3.4 |
| `prev` | Line hash of the entry before it in the same feed, across chunk boundaries; `ZERO_HASH` for the feed's first entry (ANSYBL-CHUNK §6) |
| `signature` | §4.2, by the feed's identity key |

Every entry also has an **entry timestamp**: `date_published` for a content
item, `created_at` for every other entry type. The index and seals report
entry timestamps (`first_ts`, `last_ts`).

### 7.2 Content items

A content item in `posts` is an **Ansybl 1.0 item** with `guid` and `prev`
added. It has the 1.0 item's required members (`id`, `url`,
`date_published`, `signature`, and at least one of `content_text`,
`content_html`, `content_markdown`) and no `type` member. A content item
looks like this (shown on several lines; in a chunk it is one canonical line):

```json
{
  "content_text": "No server required.",
  "date_published": "2026-08-14T10:00:00Z",
  "guid": "01J8XP2Z7Q4R9S0T1V2W3X4Y5Z",
  "id": "https://example.com/posts/no-server",
  "prev": "b3:2f81ac…",
  "signature": "ed25519:…",
  "tags": ["ansybl", "static"],
  "url": "https://example.com/posts/no-server"
}
```

Differences from a 1.0 item:

- It is signed whole (§4.2), not over a selection of fields, so tags,
  `date_modified`, attachment details, and extensions are all covered.
- It is verified against the feed's identity key (§4.3). `author` is optional
  display information; `author.public_key` is optional and ignored.
- `interactions` SHOULD be omitted. A signed entry cannot change, so counts in
  it are fixed at publication. Live counts, if a publisher offers them, belong
  outside the entry.
- `restricted` MAY be present on a preview item (ANSYBL-PM §11.6).

`id` remains the item's permanent public identifier, as in 1.0. `guid`
addresses its position in the feed. They are separate on purpose: `id` is a
URL that other publishers reference; `guid` is what the chain, redactions, and
the index use.

### 7.3 Control entries

Every other entry is a control entry: it has a `type` (§6.1) and a
`created_at` timestamp, and is defined by the section listed in §6.1.

---

## 8. Media types and discovery

| Object | Media type |
|---|---|
| Manifest, key bundle, head, index, feed list | `application/ansybl+json` |
| Chunk | `application/x-ndjson` |

Readers MUST NOT rely on `Content-Type` to decide how to parse an object; the
path determines it.

A web page that wants to point readers at a feed SHOULD include, in its
`<head>`:

```html
<link rel="alternate" type="application/ansybl+json" href="{feed_root}/feed.ansybl">
```

The link points at the manifest, never at a head or chunk.

### 8.1 Telling 1.0 from 1.1

A document fetched from a feed link is:

- a **1.1 manifest** if it has `"type": "feed_manifest"`;
- a **1.0 feed** if it has an `items` array.

A reader that finds a 1.0 feed SHOULD read it as 1.0 (ANSYBL-CHUNK §12).

---

## 9. Moving and identity rotation

A publisher may change host (same key, new URL) or rotate identity (new key,
therefore new fingerprint and new feed root). Both are announced the same way,
in two places, each signed by the **old** identity key:

- the manifest member `moved_to`, the URL of the new manifest: the
  authoritative record, found by any reader that fetches the manifest;
- a `moved` entry (§9.1) at the end of each feed type, which readers find on
  their next poll, since they poll heads far more often than manifests.

Readers SHOULD re-fetch the manifest at least once every 24 hours, even when
no head has changed, so that a `moved_to` without a `moved` entry is still
found.

**Changing host.** In this order, so that both locations hold the same chain:

1. Append a `moved` entry to each feed type, pointing at the new manifest.
2. Copy every file to the new feed root.
3. Republish the manifest at the old root with `moved_to` set.

At the new root, the `moved` entries point at that root's own manifest, so
readers there ignore them, and publishing continues after them. The
fingerprint, guids, `id`s and chain are unchanged, so nothing a reader holds is
invalidated. A reader that sees the move MUST fetch the new manifest and key
bundle and MUST confirm the fingerprint is unchanged before following.

**Rotating identity** (ANSYBL-PM §2.6). The publisher creates a new identity
and publishes a new feed root under its fingerprint, with a key bundle naming
the old fingerprint in `rotated_from`. Then, signing with the old key, it
appends a `moved` entry to each old feed type and republishes the old key
bundle with `superseded_by` and the old manifest with `moved_to`. The new
identity's feeds start new chains: the old feed's history stays where it is,
verifiable under the old key. Readers MUST surface the rotation to the user
(ANSYBL-PM §2.6).

After either, nothing more is appended at the old root.

A reader MUST NOT follow a move to a manifest whose fingerprint is neither the
same (a move) nor named by the old bundle's `superseded_by` (a rotation).

### 9.1 The `moved` entry

```json
{"created_at":"2026-09-01T12:00:00Z","guid":"01J9…","moved_to":"https://new.example/feeds/6c31…0062/feed.ansybl","prev":"b3:…","signature":"ed25519:…","type":"moved"}
```

| Member | Rule |
|---|---|
| `type` | `moved` |
| `moved_to` | URL of the new manifest. MUST equal the old manifest's `moved_to`. |
| `guid`, `prev`, `created_at`, `signature` | As for every control entry (§7) |

A reader that meets a `moved` entry whose `moved_to` is the manifest it is
already reading ignores it. Otherwise it follows the rules above. A `moved`
entry is never displayed as content.

---

## 10. Versioning

The `version` member, `https://ansybl.org/version/1.1`, appears only in the
manifest and the key bundle. Heads, indexes, and chunk lines are versioned by
the manifest that leads to them.

---

## Appendix A. Ansybl 1.0 compatibility

### A.1 What a 1.1 reader needs from 1.0

A 1.1 reader that also reads 1.0 feeds needs the 1.0 schema
(`schema/ansybl-feed.schema.json`) and the 1.0 item signing rule below.

### A.2 The 1.0 item signing form

An Ansybl 1.0 item signature is **not** over the item as published. It is
Ed25519 over the canonical bytes of a new object built from the item:

- `id`, `url`, `date_published`;
- `author`, if present, reduced to `name`, `public_key`, and `url` (if present);
- `content_text`, `content_html`, `content_markdown`, `title`, `summary`,
  `in_reply_to`, each only if present and not the empty string;
- `attachments`, if the array is not empty, each reduced to `url`,
  `mime_type`, and `size_in_bytes` and `alt_text` if present and not `0` or
  the empty string.

The key is `item.author.public_key` if the item has an `author`, otherwise the
feed's `author.public_key`.

Unsigned in 1.0, and therefore changeable by anyone between publisher and
reader: `uuid`, `tags`, `date_modified`, `interactions`, every extension, the
author's `avatar`, and an attachment's `title`, `width`, `height`,
`duration_in_seconds`, `blurhash`, and `data_uri`. Readers SHOULD treat these
as unverified.

### A.3 Errata in the 1.0 reference code

These are recorded so implementers do not copy them. The 1.0 format is not
changed by them.

1. **The 1.0 feed-level signature cannot be verified.** The reference
   `canonicalizer.js` includes the time of signing (`timestamp`) in the signed
   data but never publishes it. Readers MUST ignore the `signature` member of a
   1.0 feed document and treat feed-level fields as unsigned.
2. **Numbers.** The reference canonicalizer strips trailing zeros from the
   exponent of a number in exponent form (`1.5e30` becomes `1.5e+3`). RFC 8785
   does not. No 1.0 signed field is affected, because 1.0 signs only strings
   and the integer `size_in_bytes`.
3. **Lone surrogates.** The reference canonicalizer passes them through; RFC
   8785 requires an error.
4. **The older example files.** None of the `.ansybl` and `.json` files in
   `examples/` outside `examples/1.1/` validates against the 1.0 schema: most
   predate it, and the `sample-*.json` files carry placeholder signatures. Do
   not use them as test fixtures; use `examples/1.1/` for 1.1.

---

## Appendix B. Not yet specified

These are named somewhere in the Ansybl documents but have no definition yet.
An implementation MUST NOT invent a format for one under the reserved name.

| Item | Mentioned in | Status |
|---|---|---|
| `blocks.ansybl` | Whitepaper §10 | Reserved (§6.3) |
| Encrypted feed lists | ANSYBL-LIST §7 | Open |
| `replies`, `likes`, `boosts` entry formats | ANSYBL-CHUNK §1.1 | Reserved (§6.2) |
| `channel_key` plaintext format | ANSYBL-PM §7.2, §7.3.4 | Open; channel mode is not implementable until defined |
| Drop blinded address, drop authentication challenge | ANSYBL-PM §9 | Open; cold contact is not implementable until defined |
| Where an encrypted attachment's key is carried in the plaintext | ANSYBL-PM §5 | Open; encrypted media in private messages is not implementable until defined |
| `dm-archive` file format | ANSYBL-PM §10 | Open; local to each client, so interoperability does not depend on it |
| Index sharding | ANSYBL-CHUNK §7, §14 | Open |
| Ratchet header in envelopes | ANSYBL-PM §14 | Open |
