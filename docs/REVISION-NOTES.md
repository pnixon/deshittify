# Ansybl 1.1 drafts: revision notes

**Revision 2, 2026-12-17.** This revision makes the 1.1 drafts consistent with
each other and complete enough for two independent implementations to agree
byte for byte. It changes ANSYBL-CHUNK, ANSYBL-PM, and the whitepaper, and adds:

- [ANSYBL-CORE](ANSYBL-CORE.md): encodings, canonical form, signing, hashing,
  identity, entries, and the type registry, in one place;
- [`schema/ansybl-1.1.schema.json`](../schema/ansybl-1.1.schema.json): JSON
  Schema for every 1.1 object;
- [`schema/v1.1/`](../schema/v1.1/): reference publisher and checker;
- [`examples/1.1/`](../examples/1.1/): a signed example feed and test vectors;
- [IMPLEMENTING](IMPLEMENTING.md): an implementer's guide;
- [ANSYBL-LIST](ANSYBL-LIST.md): feed lists, defining the whitepaper's
  follow list and giving aggregators a format (§2 S18).

Each change below is one of four kinds:

- **Fixed**: the drafts contradicted themselves; the resolution follows the
  normative text over examples, and the more specific section over the summary.
- **Specified**: the drafts were silent where interoperability needs an answer,
  so this revision supplies one. **These are new rules and want maintainer
  review**; each is the smallest rule that closes the gap.
- **Relaxed**: a requirement removed where it cost implementers without
  benefiting anyone.
- **Clarified**: wording only; no implementation that read the drafts
  carefully changes.

---

## 1. Contradictions fixed

| # | Where | The drafts said | Now |
|---|---|---|---|
| F1 | CHUNK §5.2 | The text says a `posts` entry is "an Ansybl 1.0 item with two added fields"; the example beside it had `type: "short_text"` and `created_at`, and no `id`, `url`, or `date_published` | The text governs. A content item is a 1.0 item plus `guid` and `prev`, with no `type` (CORE §7.2). The example, and the preview example in PM §11.6, are corrected |
| F2 | CHUNK §5.2 vs §12, whitepaper §04 | §5.2: an entry's signature covers its canonical form minus `signature` (so it covers `prev`). §12 and the whitepaper: `prev` is "excluded from the 1.0 canonical signing form", so migration "does not require re-signing" | Entries are signed whole, `guid` and `prev` included (CORE §4.2). The 1.0 signature covers only a selection of fields (CORE A.2) and can't cover `prev`, so migrated items are re-signed **with the same key** (CHUNK §12) |
| F3 | PM §6 vs PM §1.2, CHUNK §1.1 | "Private feeds reuse the chunked feed layout without modification", then showed a different head (`private_head`, with `count` and `last_guid`) | `private` uses the standard `feed_head`; `private_head` is withdrawn |
| F4 | PM §2.3 vs 1.0 schema and code | The example key `ed25519:MCowBQYDK2VwAyEA…` is base64 of an SPKI DER wrapper (44 bytes); 1.0's schema and reference code use the raw 32-byte key, and PM's own fingerprint is "of the raw identity key bytes" | Keys are always the raw 32 bytes (CORE §3.1). Examples corrected |
| F5 | PM §4 table vs example | Table: `{tag, wrapped_key, wrap_nonce}`; example: `{tag, wk, wn}` | `wk` and `wn`, as in the example and the whitepaper |
| F6 | PM §4 example vs §3.3, §7.1 | `tag` is 16 bytes, but the example tag was 16 hex digits (8 bytes) | 32 lowercase hex digits |
| F7 | CHUNK §4 vs §9.2 | `total_count` must never decrease, or readers treat the feed as compromised; hard redaction removed lines, which decreases it | Hard redaction replaces the line with a `redacted` placeholder that keeps its guid, so counts and guids are unchanged (CHUNK §9.2) |
| F8 | CHUNK §8, §10.2, PM §8 | Readers MUST send `If-Range` with the stored `ETag` when range-fetching the open chunk. Every append changes the `ETag`, so every delta would turn into a full fetch, defeating §8's purpose | No `If-Range` for appends; the reader checks that the first new line's `prev` equals its stored tip instead (CHUNK §8.1) |
| F9 | Whitepaper specimen vs PM §4, §6 | The specimen put an `envelope` in a `posts` chunk; PM puts envelopes "in a private chunked feed" | Encrypted entries appear only in `private` (CORE §6.2); specimen corrected |
| F10 | PM §7.3.2, whitepaper §08 | On departure, each new node key is wrapped under "the key of that node's sibling subtree". A node's sibling is not below it, so the members who need the new key can't unwrap it | Wrapped under the keys of the node's non-blank children: the unchanged one off the departing path and the new one on it |
| F11 | CHUNK §3 example vs §2 | `feed_root` was `https://example.com/feeds/b3:9f2a4c1e`, a truncated fingerprint with its prefix; PM §9 used bare hex | The path segment is the full 64 hex digits, no prefix (CORE §5) |
| F12 | PM §5, §7.1 | `pad` is "a base64 run of zero bytes" and plaintext must be padded to exact sizes, but base64 strings only come in multiples of 4 characters, so exact sizes are often unreachable | `pad` is a run of `A` characters of any length (PM §5) |

## 2. Gaps specified (review these)

| # | Gap | Rule added | Where |
|---|---|---|---|
| S1 | Base64 alphabet and padding; hex case | Standard base64 with padding; lowercase hex | CORE §3.1 |
| S2 | What `prev` and `tip` are for the first entry and an empty feed | `ZERO_HASH`, as already used for chunk 0's `prev_chunk_tip` | CORE §3.2 |
| S3 | Whether the chain runs through header and seal lines ("the preceding line's canonical bytes") | Entries only; headers and seals are signed but not chained | CHUNK §6 |
| S4 | What `index_tip` hashes (served bytes or canonical form) | The canonical bytes of the whole index, signature included | CORE §4.4 |
| S5 | Whether an index exists before the first seal | Always, with an empty `chunks` | CHUNK §7 |
| S6 | Whether the 64 KiB limit counts the seal line | It does not; size is header and entries, as `open_bytes` and `bytes` report | CHUNK §5.4 |
| S7 | The hard-redaction "rewrite record" had no format | `rewrites: [{from_seq, guids, rewritten_at}]` in the signed index | CHUNK §9.2 |
| S8 | The "signed move record" (PM §12.3, whitepaper §10) had no format; identity rotation gave readers a new fingerprint but no URL | Manifest member `moved_to`, used for both moves and rotations, plus a `moved` entry at the end of each feed so that readers, who poll heads rather than manifests, notice promptly. For a host move the entry is appended before copying, so both locations hold the same chain | CORE §9 |
| S9 | Which key verifies an entry whose `author` carries its own `public_key` | Always the feed's identity key; `author` is display only | CORE §4.3 |
| S10 | `interactions` counts in signed, immutable entries | SHOULD be omitted | CORE §7.2 |
| S11 | Exact HKDF salt (string or bytes), AES-GCM associated data, wrap layout | Raw 32-byte `epk`; empty associated data; 32-byte key + 16-byte tag | PM §3.3 |
| S12 | `channel_id` format | `c:` + 32 random hex digits | PM §7.2 |
| S13 | Media types and page discovery | `application/ansybl+json`; chunks `application/x-ndjson`; `<link rel="alternate">` to the manifest | CORE §8 |
| S14 | Concurrent writers (CHUNK §14 item 3: "assumed and unstated") | Single writer per feed, now stated | CHUNK §1.2 |
| S15 | Stale caches: a 60-second head and a 60-second chunk can disagree, which the drafts would report as an integrity failure | A chunk shorter than `head.open_bytes` is a stale cache, retried later | CHUNK §8.1 |
| S16 | guid syntax beyond "sortable" | 1–64 of `[0-9A-Za-z_-]`, strictly increasing as byte strings; ULID recommended | CORE §3.4 |
| S17 | Unknown members and unknown entry types | `_` extensions are ignored by readers; unknown entry types are verified, chained, and skipped | CORE §2, §6.1 |
| S18 | The whitepaper's `follows.ansybl` was named but undefined, and there was no way to offer one subscription covering many feeds (an aggregator) | ANSYBL-LIST: a signed `feed_list` naming sources by fingerprint and feed root. Lists reference feeds rather than copying entries, so every entry is still verified against its own author's key, and redactions and moves at a source reach readers directly. Public lists live at `lists/{name}.ansybl` and are named in the manifest; `lists/follows.ansybl` is the follow list; unlisted lists can be served at a private address and must not be called private, since they are not encrypted. Per-entry curation is left to the future `boosts` type | ANSYBL-LIST |

## 3. Relaxed

| # | Was | Now | Where |
|---|---|---|---|
| R1 | Every key bundle MUST list at least one currently valid X25519 (KEM) key, rotated about every 90 days | Required only for a publisher with a `private` feed or a drop; any other publisher may omit `kem_keys` | PM §2.3 |

**Why R1.** A KEM key exists only so that others can encrypt to its holder. A
publisher that never reads private content gained nothing from one, but had to
generate, store, and rotate private keys that were never used: a scheduled job
and a store of secrets to protect, for no benefit. For a service that publishes
many public feeds on its users' behalf, that is one unused secret per feed, and
a server holding KEM private keys is exactly what PM §12.1 calls
non-conforming. Requiring keys only where they are used keeps a public-only
publisher as simple as possible; a publisher adds keys when it starts
accepting private messages. Senders lose nothing, because an identity without a
valid KEM key could never decrypt an envelope anyway.

## 4. Clarified

- Field tables added for the manifest, head, chunk header, seal, index, and the
  key bundle's `kem_keys` (CHUNK §3–§7, PM §2.3). `issued_at` and `rotated_from`,
  used in the drafts but missing from PM's table, are now listed.
- One signing rule, stated once (CORE §4.2), instead of a sentence in each
  section.
- The whitepaper is marked informative; the three specifications are normative.
- Reserved but undefined names (`blocks.ansybl`, the
  `replies`, `likes`, and `boosts` entry formats, `channel_key`, drop
  addressing) are listed in CORE Appendix B, so implementers know not to guess.
- 1.0 errata are recorded (CORE A.3): the unverifiable feed-level signature,
  the canonicalizer's exponent bug, lone surrogates, and the pre-1.0 files in
  `examples/`.

## 5. Observations for the maintainer

1. **The 500-entry seal limit never fires.** Every entry carries `prev`
   (≈70 bytes with its name) and `signature` (≈100 bytes), and a `guid`, so no
   line is shorter than about 200 bytes, and 64 KiB holds at most about 320 of
   them. Either the 500-entry limit can go, or the size limit should rise if
   500 was the intended bound. Nothing in this revision depends on the choice.
2. **AES-GCM associated data is empty** (S11). That is sound here: each
   envelope body has a fresh random key, and each envelope is signed whole.
   Binding the channel ID and epoch as associated data for `channel_message`
   would be slightly tidier and is worth deciding before anyone implements
   channels.
3. **Identity rotation restarts the chain.** Because paths are anchored to the
   fingerprint, a new identity means a new feed root and new chains; the old
   history stays verifiable where it is. That follows from the drafts but was
   never said; CORE §9 now says it.
4. **Hard-redacted sealed chunks stay cached.** A rewritten sealed chunk has
   the same URL as before, but was served with a one-year `immutable`
   directive, so caches can keep serving the old bytes. CHUNK §9.2 already says
   so; readers will see chain mismatches until those caches expire, and the
   rewrite record is what tells them why.

## 6. Still open

See CORE Appendix B for names reserved without a definition, CHUNK §14, and
PM §14.
