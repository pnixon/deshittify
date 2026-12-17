# Ansybl Feed Lists

**Specification ANSYBL-LIST, draft revision 1 (2026-12-17)**
Status: Draft for review · Part of Ansybl 1.1

The key words MUST, MUST NOT, REQUIRED, SHALL, SHALL NOT, SHOULD, SHOULD NOT,
RECOMMENDED, MAY, and OPTIONAL are to be interpreted as described in RFC 2119.

This document relies on [ANSYBL-CORE](ANSYBL-CORE.md) for encodings, canonical
form, signing, and feed roots, and on [ANSYBL-CHUNK](ANSYBL-CHUNK.md) for
retrieving the feeds a list names.

---

## 1. Overview

A **feed list** is a signed document naming other feeds. It is how Ansybl
expresses three things that are the same shape:

- **Follows**: the feeds a publisher follows, published so that their social
  graph travels with them when they move (the whitepaper's `follows.ansybl`).
- **Curated collections**: "games I'm watching", "friends", a webring.
- **Aggregators**: a service that offers one subscription covering many feeds,
  such as a personal timeline built from everything a person follows.

A feed list **references** feeds; it does not copy their entries. A reader
that subscribes to a list fetches each listed feed itself and merges them. So:

- every entry is verified against its **own author's** key, and the list's
  publisher cannot alter, forge, or misattribute anything;
- withdrawals, redactions, and moves at a source reach the reader directly;
- the list is one small static file, cheap to host and to cache;
- polling cost is one head request per source, which ANSYBL-CHUNK makes cheap
  (a 304 of about 200 bytes for an unchanged feed).

Curation is per feed. Choosing individual entries from other feeds, with the
chooser's own ordering or commentary, is re-sharing, which belongs to the
reserved `boosts` feed type (ANSYBL-CORE §6.2) and is not defined here.

---

## 2. Document

```json
{
  "version": "https://ansybl.org/version/1.1",
  "type": "feed_list",
  "fingerprint": "b3:6c3104…0062",
  "publisher": "https://example.com/feeds/6c3104…0062",
  "title": "Who I follow",
  "sources": [
    {
      "fingerprint": "b3:1f0e9a…77c2",
      "feed_root": "https://other.example/feeds/1f0e9a…77c2",
      "title": "Other Example"
    },
    {
      "fingerprint": "b3:a40b15…09de",
      "feed_root": "https://games.example/feeds/a40b15…09de",
      "feeds": ["posts"]
    }
  ],
  "updated_at": "2026-08-14T10:00:00Z",
  "signature": "ed25519:…"
}
```

| Field | Req | Description |
|---|---|---|
| `version` | MUST | `https://ansybl.org/version/1.1` |
| `type` | MUST | `feed_list` |
| `fingerprint` | MUST | Fingerprint of the identity that signs the list. |
| `publisher` | MUST | Feed root of that identity, where its `keys.ansybl` is. MUST end with the fingerprint's hex (ANSYBL-CORE §5). |
| `title` | MUST | 1–200 characters. |
| `description` | MAY | Up to 500 characters. |
| `unlisted` | MAY | `true` for a list served at a private address (§3.2). Readers MUST NOT publish or show its address to others. |
| `sources` | MUST | The listed feeds (§2.1), possibly empty. Order is the publisher's preferred display order. |
| `updated_at` | MUST | When the list was last written. |
| `signature` | MUST | ANSYBL-CORE §4.2, by the identity named in `fingerprint`. |

### 2.1 Sources

| Field | Req | Description |
|---|---|---|
| `fingerprint` | MUST | The source's fingerprint. |
| `feed_root` | MUST | The source's feed root. MUST end with the fingerprint's hex. |
| `feeds` | MAY | Feed types to include, from ANSYBL-CORE §6.2. Default `["posts"]`. Types the source does not publish are ignored. |
| `title` | MAY | A display name chosen by the list's publisher. Readers SHOULD prefer the source's own manifest `title` and MAY show this one as a label. |

A list MUST NOT name the same fingerprint twice. A source is always a feed
root, never another list: lists do not nest in this version, which keeps
retrieval bounded and free of loops.

Publishers SHOULD keep a list under 1 MiB (roughly 5,000 sources). Readers MAY
refuse larger lists.

---

## 3. Location

### 3.1 Public lists

A publisher's public lists live under its own feed root:

```
{feed_root}/lists/{name}.ansybl
```

`{name}` is 1–64 characters from `a-z`, `0-9`, and `-`, beginning with a letter
or digit. The manifest's `lists` member (ANSYBL-CHUNK §3) names every public
list, so readers can find them.

The name **`follows`** is reserved for the list of feeds the publisher follows.
A publisher that publishes its follows MUST use `lists/follows.ansybl`.

A public list's `publisher` MUST be the feed root it is served under.

Public lists SHOULD be served with `Cache-Control: public, max-age=300` and a
strong `ETag`.

### 3.2 Unlisted lists

A list MAY instead be served at any other address, for example one containing
a long random token, given only to the people meant to read it. Such a list
MUST set `"unlisted": true`, MUST NOT be named in the manifest, and SHOULD be
served with `Cache-Control: private, max-age=300` and
`Referrer-Policy: no-referrer`.

An unlisted list is **not encrypted**. Anyone who learns its address can read
it, and every source it names is a public feed. Interfaces MUST NOT describe an
unlisted list as private or secret; "unlisted" or "shared by link" is accurate.
Publishers that need confidentiality must wait for encrypted lists, which are
not yet specified.

---

## 4. Publishing an aggregator

An aggregator is a publisher whose product is a list. To offer a subscription
covering many feeds, it:

1. holds an identity and a feed root like any publisher (it MAY also publish
   feeds of its own there);
2. signs a feed list naming the sources, and serves it publicly (§3.1) or
   unlisted (§3.2);
3. re-signs and republishes the list whenever its sources change, with a new
   `updated_at`;
4. updates a source's `feed_root` when that source moves (ANSYBL-CORE §9).

The aggregator never serves its sources' entries; readers get them from the
sources. A service that offers one list per user, such as a personal timeline,
publishes one unlisted list per user, signed by an identity that acts for that
user.

---

## 5. Reading a list

A reader subscribing to a list:

1. Fetches the list, then the key bundle at `{publisher}/keys.ansybl`. It
   computes the bundle's fingerprint, confirms it equals the list's
   `fingerprint` and the last segment of `publisher`, and verifies the list's
   signature with the bundle's `identity`. A list that fails any of these MUST
   NOT be used.
2. For each source, retrieves the feed as ANSYBL-CHUNK §10 describes, and
   additionally confirms that the source's key bundle has the fingerprint the
   list gives. A mismatch means the host at `feed_root` is serving a different
   identity's feed; the reader MUST skip that source and SHOULD report it.
3. Merges the sources' entries for display, ordered by entry timestamp
   (ANSYBL-CORE §7.1), with duplicates identified by source fingerprint and
   guid.
4. Re-fetches the list when its cache lifetime expires, and at least once every
   24 hours, and starts or stops polling sources as they are added or removed.

Every entry MUST be attributed to its source, never to the list's publisher. A
list vouches only that its publisher chose those feeds. It says nothing about
their authors, and readers MUST NOT show list membership as verification of a
source.

A reader MAY also show a list without subscribing to it, as a directory of
feeds to follow individually.

---

## 6. Conformance

A conforming **publisher** of a list MUST:

- sign the list with the identity named in `fingerprint`, whose key bundle is at
  `publisher`;
- name each source by both fingerprint and feed root, each fingerprint once;
- serve public lists at `lists/{name}.ansybl` and name them in the manifest;
- mark unlisted lists `"unlisted": true` and never describe them as private.

A conforming **reader** MUST:

- verify the list's signature and its publisher's fingerprint before using it;
- verify each source against the fingerprint the list gives, and skip
  mismatches;
- verify every entry against its source's own key, as for any feed;
- attribute entries to their sources, and never present list membership as
  verification.

---

## 7. Open problems

1. **Encrypted lists.** An unlisted list hides nothing from whoever has its
   address. A list encrypted to a set of readers, using ANSYBL-PM envelopes,
   would make private follow lists genuinely private.
2. **Entry-level curation.** Choosing individual entries, rather than whole
   feeds, needs the `boosts` feed type.
3. **Filters.** Per-source filters beyond feed type, such as tags, are not
   specified. Readers that want them can apply their own.
4. **List history.** A list is replaced whole, so earlier versions are not
   kept. That is deliberate: a log of every follow and unfollow would publish
   more about the publisher than the current list does.
