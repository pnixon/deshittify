/**
 * Stream-level AES-256-GCM encryption/decryption.
 *
 * The "stream key" is a 32-byte symmetric key shared with authorised
 * recipients via the ECIES grant mechanism in grants.js.
 *
 * Payload wire format (all byte strings are base64url, no padding):
 *   { algorithm, key_version, iv, ciphertext, tag }
 *
 * The 12-byte IV is generated fresh for every encrypt call.
 * The auth tag (16 bytes) is stored separately so the sig_input string
 * can reference it directly as specified.
 */

import { gcm } from '@noble/ciphers/aes';
import { randomBytes } from '@noble/hashes/utils';
import { toB64url, fromB64url } from './keys.js';

/**
 * Encrypts a JSON string with AES-256-GCM.
 *
 * @param {Uint8Array} streamKey  32-byte AES-256 stream key
 * @param {string}     plaintextJson  UTF-8 JSON to encrypt
 * @param {number}     [keyVersion=1]
 * @returns {{ algorithm, key_version, iv, ciphertext, tag }}  All byte fields are base64url strings
 */
export function encryptPayload(streamKey, plaintextJson, keyVersion = 1) {
  const iv        = randomBytes(12);
  const plaintext = new TextEncoder().encode(plaintextJson);

  // noble/ciphers gcm.encrypt returns ciphertext || tag (tag is last 16 bytes)
  const encrypted  = gcm(streamKey, iv).encrypt(plaintext);
  const ciphertext = encrypted.slice(0, -16);
  const tag        = encrypted.slice(-16);

  return {
    algorithm:   'aes-256-gcm',
    key_version: keyVersion,
    iv:          toB64url(iv),
    ciphertext:  toB64url(ciphertext),
    tag:         toB64url(tag)
  };
}

/**
 * Decrypts a payload object produced by encryptPayload.
 *
 * @param {Uint8Array} streamKey
 * @param {{ iv, ciphertext, tag }} payload
 * @returns {string} UTF-8 JSON plaintext
 * @throws if the auth tag check fails (wrong key, tampered ciphertext)
 */
export function decryptPayload(streamKey, payload) {
  const iv         = fromB64url(payload.iv);
  const ciphertext = fromB64url(payload.ciphertext);
  const tag        = fromB64url(payload.tag);

  // Reassemble ciphertext || tag for noble GCM decrypt
  const combined = new Uint8Array(ciphertext.length + 16);
  combined.set(ciphertext);
  combined.set(tag, ciphertext.length);

  const plain = gcm(streamKey, iv).decrypt(combined);
  return new TextDecoder().decode(plain);
}
