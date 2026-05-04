/**
 * ECIES key encapsulation for stream key distribution.
 *
 * Grant encryption (owner → recipient):
 *   1. Generate ephemeral X25519 keypair
 *   2. ECDH(ephPriv, recipient.encPub) → sharedSecret
 *   3. HKDF-SHA256(ikm=sharedSecret, salt=ephPub, info=…) → kek  (32 bytes)
 *   4. AES-256-GCM(key=kek, iv=random12, plaintext=streamKey) → ciphertext+tag
 *   5. Store: ephemeral_public_key, encrypted_stream_key = base64url(iv||ciphertext||tag)
 *
 * Grant decryption (recipient):
 *   1. ECDH(myPriv, grant.ephemeralPub) → sharedSecret
 *   2. Same HKDF → kek
 *   3. AES-256-GCM decrypt with iv from first 12 bytes of encrypted_stream_key
 */

import { x25519 } from '@noble/curves/x25519';
import { gcm }    from '@noble/ciphers/aes';
import { hkdf }   from '@noble/hashes/hkdf';
import { sha256 } from '@noble/hashes/sha256';
import { randomBytes } from '@noble/hashes/utils';
import { toB64url, fromB64url } from './keys.js';

const KEM = 'x25519-hkdf-sha256-aes256gcm';

function deriveKek(sharedSecret, ephPub, streamId, recipientFingerprint) {
  const info = new TextEncoder().encode(
    `ansybl-stream-key-v1|${streamId}|${recipientFingerprint}`
  );
  // HKDF-SHA256(ikm=sharedSecret, salt=ephPub, info=…, len=32)
  return hkdf(sha256, sharedSecret, ephPub, info, 32);
}

/**
 * Wraps a 32-byte stream key for a single recipient.
 *
 * @param {Uint8Array} streamKey             32-byte AES-256 stream key
 * @param {string}     streamId              e.g. "subscribers"
 * @param {Uint8Array} recipientPublicKey    recipient's 32-byte X25519 public key
 * @param {string}     recipientFingerprint  "sha256:<hex>"
 * @returns Grant object (add granted_at before saving)
 */
export function grantStreamKey(streamKey, streamId, recipientPublicKey, recipientFingerprint) {
  const ephPriv      = randomBytes(32);
  const ephPub       = x25519.getPublicKey(ephPriv);
  const sharedSecret = x25519.getSharedSecret(ephPriv, recipientPublicKey);
  const kek          = deriveKek(sharedSecret, ephPub, streamId, recipientFingerprint);

  const iv        = randomBytes(12);
  const encrypted = gcm(kek, iv).encrypt(streamKey);  // ciphertext(32) || tag(16)

  // Wire format: iv(12) || ciphertext(32) || tag(16) = 60 bytes
  const blob = new Uint8Array(12 + encrypted.length);
  blob.set(iv);
  blob.set(encrypted, 12);

  return {
    recipient_fingerprint: recipientFingerprint,
    kem:                    KEM,
    ephemeral_public_key:   toB64url(ephPub),
    encrypted_stream_key:   toB64url(blob)
  };
}

/**
 * Recovers the stream key from a grant addressed to us.
 *
 * @param {object}     grant              Grant object from key-distribution file
 * @param {string}     streamId
 * @param {Uint8Array} myPrivateKey       Our 32-byte X25519 private key
 * @param {string}     myFingerprint      "sha256:<hex>"
 * @returns {Uint8Array} 32-byte stream key
 * @throws if decryption fails (wrong key or tampered grant)
 */
export function decryptGrant(grant, streamId, myPrivateKey, myFingerprint) {
  const ephPub       = fromB64url(grant.ephemeral_public_key);
  const blob         = fromB64url(grant.encrypted_stream_key);
  const sharedSecret = x25519.getSharedSecret(myPrivateKey, ephPub);
  const kek          = deriveKek(sharedSecret, ephPub, streamId, myFingerprint);

  // Split: iv(12) || ciphertext+tag(48)
  const iv             = blob.slice(0, 12);
  const ciphertextTag  = blob.slice(12);

  return new Uint8Array(gcm(kek, iv).decrypt(ciphertextTag));
}
