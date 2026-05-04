# ansybl-crypto

Cryptographic primitives for the Ansybl security system. ESM-only Node.js module, no browser build — use `window.crypto.subtle` directly in the browser (see `signal/reader.html`).

## Install

```bash
cd crypto
npm install
```

## Modules

| File | Purpose |
|------|---------|
| `keys.js` | Identity keygen, fingerprinting, encrypted keyfile save/load |
| `encrypt.js` | AES-256-GCM stream payload encryption/decryption |
| `grants.js` | ECIES key encapsulation for stream key distribution |
| `sign.js` | Ed25519 signing and verification for feeds and distribution files |

## Primitives

| Purpose | Algorithm | Library |
|---------|-----------|---------|
| Key agreement | X25519 (RFC 7748) | `@noble/curves/x25519` |
| Content encryption | AES-256-GCM (NIST SP 800-38D) | `@noble/ciphers/aes` |
| Key derivation | HKDF-SHA256 (RFC 5869) | `@noble/hashes/hkdf` |
| Signing | Ed25519 (RFC 8032) | `@noble/curves/ed25519` |
| KDF for keyfile | PBKDF2-SHA256, 600k iterations | `@noble/hashes/pbkdf2` |
| Random generation | OS CSPRNG | `@noble/hashes/utils` |
| Encoding | base64url no-padding (RFC 4648 §5) | Node.js `Buffer` |

## End-to-end example

```js
import {
  generateIdentity, generateStreamKey, identityToPublicMeta, defaultKeyPath,
  saveIdentity, loadIdentity, fingerprintKey, toB64url, fromB64url
} from './keys.js';
import { encryptPayload, decryptPayload } from './encrypt.js';
import { grantStreamKey, decryptGrant }   from './grants.js';
import { signFeed, verifyFeed, signDistribution } from './sign.js';

// ─── 1. Owner generates identity ────────────────────────────────────────────

const owner     = generateIdentity();
const streamKey = generateStreamKey();  // 32 random bytes

console.log('Owner encryption fingerprint:', owner.encryption.fingerprint);
console.log('Owner signing    fingerprint:', owner.signing.fingerprint);

// Save to ~/.ansybl/keys.enc (password-protected, PBKDF2 + AES-256-GCM)
saveIdentity(owner, 'my-secret-password', defaultKeyPath());

// ─── 2. Owner encrypts a stream payload ─────────────────────────────────────

const plaintext = JSON.stringify({
  meta:  { author: 'Pete', handle: '@pete', feed_url: 'https://pete.example.com/sub.json', follows: [] },
  posts: [{ guid: 'abc', type: 'short_text', content: 'subscriber-only post', created_at: new Date().toISOString(), tags: null, reply_to: null, boost_of: null }]
});

const encryptedFeedDoc = {
  ansybl:            '1.0',
  type:              'signal-feed',
  encrypted:         true,
  stream_id:         'subscribers',
  owner_fingerprint: owner.signing.fingerprint,
  payload:           encryptPayload(streamKey, plaintext, 1)
};

// Sign the envelope
const signed = signFeed(owner.signing.privateKey, encryptedFeedDoc);
console.log('Signature valid?', verifyFeed(owner.signing.publicKey, signed));

// ─── 3. Owner grants stream key to a subscriber ──────────────────────────────

const subscriber = generateIdentity();  // subscriber's identity

const grant = {
  ...grantStreamKey(
    streamKey,
    'subscribers',
    subscriber.encryption.publicKey,
    subscriber.encryption.fingerprint
  ),
  granted_at: new Date().toISOString()
};

const distDoc = {
  ansybl:            '1.0',
  type:              'key-distribution',
  stream_id:         'subscribers',
  stream_url:        'https://pete.example.com/subscribers.json',
  owner_fingerprint: owner.signing.fingerprint,
  key_version:       1,
  valid_from:        new Date().toISOString(),
  grants:            [grant]
};

const signedDist = signDistribution(owner.signing.privateKey, distDoc);

// ─── 4. Subscriber decrypts ──────────────────────────────────────────────────

// Subscriber finds their grant
const myGrant = signedDist.grants.find(
  g => g.recipient_fingerprint === subscriber.encryption.fingerprint
);

const recoveredKey = decryptGrant(
  myGrant,
  'subscribers',
  subscriber.encryption.privateKey,
  subscriber.encryption.fingerprint
);

const decrypted = decryptPayload(recoveredKey, signed.payload);
console.log('Decrypted posts:', JSON.parse(decrypted).posts[0].content);
// → "subscriber-only post"
```

## Grant wire format

`encrypted_stream_key` is `base64url(iv[12] || AES-GCM(streamKey)[32] || tag[16])` — 60 bytes total, no separate IV field needed.

## Keyfile format

```json
{
  "version": 1,
  "kdf": "pbkdf2-sha256",
  "iterations": 600000,
  "algorithm": "aes-256-gcm",
  "salt": "<base64url-32-bytes>",
  "iv":   "<base64url-12-bytes>",
  "ciphertext": "<base64url>",
  "tag":        "<base64url-16-bytes>"
}
```

Plaintext (before encryption) is a JSON object with `encryption` and `signing` sub-objects, each containing `privateKey`, `publicKey`, and `fingerprint`.
