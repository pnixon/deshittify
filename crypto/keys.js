/**
 * Key generation, serialisation, and encrypted keyfile storage.
 *
 * Identity: two independent keypairs per Ansybl user
 *   - encryption: X25519 (for receiving ECIES-wrapped stream keys)
 *   - signing:    Ed25519 (for signing feeds and key-distribution files)
 *
 * Keyfile format: JSON, AES-256-GCM over PBKDF2-SHA256-derived key
 */

import { x25519 } from '@noble/curves/x25519';
import { ed25519 } from '@noble/curves/ed25519';
import { sha256 } from '@noble/hashes/sha256';
import { pbkdf2 } from '@noble/hashes/pbkdf2';
import { gcm } from '@noble/ciphers/aes';
import { randomBytes } from '@noble/hashes/utils';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { dirname, join } from 'path';
import { homedir } from 'os';

// ─── Encoding helpers ────────────────────────────────────────────────────────

export function toB64url(bytes) {
  return Buffer.from(bytes).toString('base64url');
}

export function fromB64url(str) {
  return new Uint8Array(Buffer.from(str, 'base64url'));
}

// ─── Fingerprinting ──────────────────────────────────────────────────────────

/** Returns "sha256:<64-hex-chars>" from raw public key bytes */
export function fingerprintKey(publicKeyBytes) {
  const hash = sha256(publicKeyBytes);
  return 'sha256:' + Buffer.from(hash).toString('hex');
}

export function serializePublicKey(bytes) { return toB64url(bytes); }
export function deserializePublicKey(b64url) { return fromB64url(b64url); }

// ─── Key generation ──────────────────────────────────────────────────────────

/**
 * Returns 32 random bytes for use as an AES-256 stream key.
 * Uses the OS CSPRNG via noble/hashes.
 */
export function generateStreamKey() {
  return randomBytes(32);
}

/**
 * Generates a fresh Ansybl identity: one X25519 keypair for encryption
 * and one Ed25519 keypair for signing.
 *
 * @returns {{
 *   encryption: { privateKey: Uint8Array, publicKey: Uint8Array, fingerprint: string },
 *   signing:    { privateKey: Uint8Array, publicKey: Uint8Array, fingerprint: string }
 * }}
 */
export function generateIdentity() {
  const encPriv = randomBytes(32);   // X25519 private key is any 32 random bytes
  const encPub  = x25519.getPublicKey(encPriv);

  const sigPriv = ed25519.utils.randomPrivateKey();
  const sigPub  = ed25519.getPublicKey(sigPriv);

  return {
    encryption: { privateKey: encPriv, publicKey: encPub, fingerprint: fingerprintKey(encPub) },
    signing:    { privateKey: sigPriv, publicKey: sigPub, fingerprint: fingerprintKey(sigPub) }
  };
}

// ─── Keyfile persistence ─────────────────────────────────────────────────────

const PBKDF2_ITERATIONS = 600_000;  // OWASP 2024 recommendation for PBKDF2-SHA256

/**
 * Encrypts identity to disk with a password-derived key.
 * Format: JSON with PBKDF2 params + AES-256-GCM ciphertext.
 */
export function saveIdentity(identity, password, filePath) {
  mkdirSync(dirname(filePath), { recursive: true });

  const plain = JSON.stringify({
    encryption: {
      privateKey:  toB64url(identity.encryption.privateKey),
      publicKey:   toB64url(identity.encryption.publicKey),
      fingerprint: identity.encryption.fingerprint
    },
    signing: {
      privateKey:  toB64url(identity.signing.privateKey),
      publicKey:   toB64url(identity.signing.publicKey),
      fingerprint: identity.signing.fingerprint
    }
  });

  const salt = randomBytes(32);
  const iv   = randomBytes(12);
  const pwBytes = typeof password === 'string'
    ? new TextEncoder().encode(password)
    : password;

  const key = pbkdf2(sha256, pwBytes, salt, { c: PBKDF2_ITERATIONS, dkLen: 32 });
  const encrypted = gcm(key, iv).encrypt(new TextEncoder().encode(plain));
  // encrypted = ciphertext || tag (noble appends 16-byte GCM tag)
  const ciphertext = encrypted.slice(0, -16);
  const tag        = encrypted.slice(-16);

  const keyfile = {
    version: 1,
    kdf: 'pbkdf2-sha256',
    iterations: PBKDF2_ITERATIONS,
    algorithm: 'aes-256-gcm',
    salt:       toB64url(salt),
    iv:         toB64url(iv),
    ciphertext: toB64url(ciphertext),
    tag:        toB64url(tag)
  };

  writeFileSync(filePath, JSON.stringify(keyfile, null, 2) + '\n', 'utf8');
}

/**
 * Loads and decrypts an identity from disk.
 * Throws on wrong password (AES-GCM auth tag failure).
 */
export function loadIdentity(password, filePath) {
  const kf = JSON.parse(readFileSync(filePath, 'utf8'));

  const salt       = fromB64url(kf.salt);
  const iv         = fromB64url(kf.iv);
  const ciphertext = fromB64url(kf.ciphertext);
  const tag        = fromB64url(kf.tag);
  const pwBytes    = typeof password === 'string'
    ? new TextEncoder().encode(password)
    : password;

  const key = pbkdf2(sha256, pwBytes, salt, { c: kf.iterations, dkLen: 32 });

  // Reassemble ciphertext || tag for noble GCM decrypt
  const combined = new Uint8Array(ciphertext.length + 16);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);

  const plain = gcm(key, iv).decrypt(combined);
  const data  = JSON.parse(new TextDecoder().decode(plain));

  return {
    encryption: {
      privateKey:  fromB64url(data.encryption.privateKey),
      publicKey:   fromB64url(data.encryption.publicKey),
      fingerprint: data.encryption.fingerprint
    },
    signing: {
      privateKey:  fromB64url(data.signing.privateKey),
      publicKey:   fromB64url(data.signing.publicKey),
      fingerprint: data.signing.fingerprint
    }
  };
}

export function defaultKeyPath() {
  return join(homedir(), '.ansybl', 'keys.enc');
}

/** Serialises an identity's public halves to the JSON shape used in feed meta.keys */
export function identityToPublicMeta(identity) {
  return {
    encryption: {
      algorithm:   'x25519',
      public_key:  toB64url(identity.encryption.publicKey),
      fingerprint: identity.encryption.fingerprint
    },
    signing: {
      algorithm:   'ed25519',
      public_key:  toB64url(identity.signing.publicKey),
      fingerprint: identity.signing.fingerprint
    }
  };
}
