/**
 * Ed25519 signing and verification for Ansybl documents.
 *
 * Signed document types and their canonical sig_input strings:
 *
 *   encrypted-feed:
 *     stream_id|owner_fingerprint|key_version|iv|ciphertext|tag
 *
 *   key-distribution:
 *     stream_id|owner_fingerprint|key_version|valid_from|sha256:<hex(sha256(grants_json))>
 *
 *   public-feed:
 *     sha256:<hex(sha256(posts_json))>|feed_url|updated_at
 *
 * Signatures are Ed25519 over the UTF-8 bytes of the sig_input string.
 * Stored as base64url (no padding), 64 bytes.
 */

import { ed25519 } from '@noble/curves/ed25519';
import { sha256 }  from '@noble/hashes/sha256';
import { toB64url, fromB64url } from './keys.js';

// ─── Canonical sig_input construction ────────────────────────────────────────

/**
 * Builds the canonical sig_input string for a given document type.
 * Call this before signing and after loading to verify.
 */
export function buildSigInput(doc, docType) {
  switch (docType) {
    case 'encrypted-feed': {
      const p = doc.payload;
      return [
        doc.stream_id,
        doc.owner_fingerprint,
        String(p.key_version),
        p.iv,
        p.ciphertext,
        p.tag
      ].join('|');
    }

    case 'key-distribution': {
      const grantsJson  = JSON.stringify(doc.grants);
      const grantsHash  = Buffer.from(sha256(new TextEncoder().encode(grantsJson))).toString('hex');
      return [
        doc.stream_id,
        doc.owner_fingerprint,
        String(doc.key_version),
        doc.valid_from,
        `sha256:${grantsHash}`
      ].join('|');
    }

    case 'public-feed': {
      const postsJson = JSON.stringify(doc.posts ?? []);
      const postsHash = Buffer.from(sha256(new TextEncoder().encode(postsJson))).toString('hex');
      const updatedAt = doc.updated_at ?? new Date().toISOString();
      return [
        `sha256:${postsHash}`,
        doc.meta.feed_url,
        updatedAt
      ].join('|');
    }

    default:
      throw new Error(`Unknown docType for sig_input: ${docType}`);
  }
}

// ─── Low-level sign / verify ─────────────────────────────────────────────────

function signInput(sigInput, privateKey) {
  const msg = new TextEncoder().encode(sigInput);
  return toB64url(ed25519.sign(msg, privateKey));
}

function verifyInput(sigInput, sigB64url, publicKey) {
  try {
    const msg = new TextEncoder().encode(sigInput);
    const sig = fromB64url(sigB64url);
    return ed25519.verify(sig, msg, publicKey);
  } catch {
    return false;
  }
}

// ─── Document-level helpers ──────────────────────────────────────────────────

/**
 * Signs an encrypted stream envelope or public feed.
 * Returns a new object with sig and sig_input fields added.
 */
export function signFeed(signingPrivateKey, feedObject) {
  const docType  = feedObject.encrypted ? 'encrypted-feed' : 'public-feed';
  const sigInput = buildSigInput(feedObject, docType);
  return { ...feedObject, sig: signInput(sigInput, signingPrivateKey), sig_input: sigInput };
}

/**
 * Signs a key-distribution file.
 * Returns a new object with sig and sig_input fields added.
 */
export function signDistribution(signingPrivateKey, distObject) {
  const sigInput = buildSigInput(distObject, 'key-distribution');
  return { ...distObject, sig: signInput(sigInput, signingPrivateKey), sig_input: sigInput };
}

/** Verifies the signature on an encrypted or public feed. Returns true/false. */
export function verifyFeed(signingPublicKey, feedObject) {
  if (!feedObject.sig || !feedObject.sig_input) return false;
  return verifyInput(feedObject.sig_input, feedObject.sig, signingPublicKey);
}

/** Verifies the signature on a key-distribution file. Returns true/false. */
export function verifyDistribution(signingPublicKey, distObject) {
  if (!distObject.sig || !distObject.sig_input) return false;
  return verifyInput(distObject.sig_input, distObject.sig, signingPublicKey);
}
