# Ansybl Documentation

## Protocol Specification (Ansybl 1.1, draft)

**Start here:** [Implementing Ansybl 1.1](IMPLEMENTING.md) — what to read, what to build, and how to test it.

### Normative

- **[ANSYBL-CORE](ANSYBL-CORE.md)** — Encodings, RFC 8785 canonical form, the signing rule, hashes and fingerprints, feed roots, entry shape, the type registry, discovery, and moving. Every other document relies on it.

- **[ANSYBL-CHUNK](ANSYBL-CHUNK.md)** — Chunked Feeds. Manifest, head, NDJSON chunks, hash chaining, sealing, index, redaction, differential retrieval, and caching.

- **[ANSYBL-LIST](ANSYBL-LIST.md)** — Feed Lists. Signed lists of feeds: a publisher's follows, curated collections, and aggregators that offer one subscription covering many feeds.

- **[ANSYBL-PM](ANSYBL-PM.md)** — Private Messaging. Key bundles (§2, needed by every publisher), sealed envelopes, recipient scanning, channels and key trees, restricted audiences, cold contact, and retention.

### Supporting

- **[JSON Schema for 1.1](../schema/ansybl-1.1.schema.json)** — every 1.1 object, by definition name.
- **[Example feed and test vectors](../examples/1.1/)** — a complete signed feed, reproducible byte for byte.
- **[Reference checker](../schema/v1.1/)** — `node v1.1/check.js <feed root>` verifies signatures, chain, and structure.
- **[Revision notes](REVISION-NOTES.md)** — what changed in draft revision 2, and why.

### Informative

- **[Ansybl 1.1 Whitepaper](whitepaper.html)** — Motivation and design rationale. Where it summarizes a rule, the specifications govern.

### Ansybl 1.0

- **[1.0 JSON Schema](../schema/ansybl-feed.schema.json)**, with the 1.0 item signing form and errata in [ANSYBL-CORE Appendix A](ANSYBL-CORE.md#appendix-a-ansybl-10-compatibility).

## Operational Guides

- **[Deployment Guide](deployment-guide.md)** — How to deploy and host an Ansybl node, including R2/S3 configuration, DNS, and bridge setup.

- **[Troubleshooting](troubleshooting.md)** — Common issues, error codes, and debugging procedures.
