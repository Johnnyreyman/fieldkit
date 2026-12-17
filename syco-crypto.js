/* ============================================================
   syco-crypto.js — encrypted .syco vault (inspired by MoneyVault)
   Header + AES-256-GCM + PBKDF2-HMAC-SHA256
   ============================================================ */
(function (global) {
  'use strict';
  const SyCo = global.SyCo = global.SyCo || {};
  const C = SyCo.crypto = {};

  C.VAULT_FORMAT = 'SyCoBusiness';
  C.FORMAT_VERSION = 1;
  C.KDF = 'PBKDF2-HMAC-SHA256';
  C.CIPHER = 'AES-256-GCM';
  C.ITERATIONS = 600000;
  C.SALT_BYTES = 32;
  C.IV_BYTES = 12;
  C.KEY_BITS = 256;
  C.MAGIC = 'SYCO';

  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function bytesToB64(bytes) {
    let bin = '';
    const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const CHUNK = 0x8000;
    for (let i = 0; i < arr.length; i += CHUNK) bin += String.fromCharCode.apply(null, arr.subarray(i, i + CHUNK));
    return btoa(bin);
  }
  function b64ToBytes(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  C.bytesToB64 = bytesToB64;
  C.b64ToBytes = b64ToBytes;

  function randomBytes(n) { const b = new Uint8Array(n); crypto.getRandomValues(b); return b; }

  async function deriveKey(password, saltBytes, iterations) {
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
      baseKey, C.KEY_BITS
    );
    return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }

  C.encryptVault = async function (dataObj, password, opts = {}) {
    const salt = randomBytes(C.SALT_BYTES);
    const iv = randomBytes(C.IV_BYTES);
    const iterations = opts.iterations || C.ITERATIONS;
    const key = await deriveKey(password, salt, iterations);
    const now = new Date().toISOString();
    dataObj.meta = dataObj.meta || {};
    dataObj.meta.updatedAt = now;
    if (!dataObj.meta.createdAt) dataObj.meta.createdAt = now;
    const plaintext = enc.encode(JSON.stringify(dataObj));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext);

    return {
      magic: C.MAGIC,
      format: C.VAULT_FORMAT,
      formatVersion: C.FORMAT_VERSION,
      header: {
        name: (dataObj.meta && dataObj.meta.name) || opts.name || 'FieldKit',
        kdf: C.KDF,
        iterations,
        salt: bytesToB64(salt),
        cipher: C.CIPHER,
        iv: bytesToB64(iv),
        createdAt: now,
        updatedAt: now
      },
      payload: bytesToB64(cipherBuf)
    };
  };

  C.decryptVault = async function (vault, password) {
    if (!vault || typeof vault !== 'object') throw new Error('Not a valid vault file.');
    if (vault.magic && vault.magic !== C.MAGIC) throw new Error('Not a SyCo vault.');
    const h = vault.header || {};
    const salt = b64ToBytes(h.salt);
    const iv = b64ToBytes(h.iv);
    const key = await deriveKey(password, salt, h.iterations || C.ITERATIONS);
    let plainBuf;
    try {
      plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, b64ToBytes(vault.payload));
    } catch (e) {
      const err = new Error('Incorrect password or corrupted vault.');
      err.code = 'BAD_PASSWORD';
      throw err;
    }
    return JSON.parse(dec.decode(plainBuf));
  };

  C.isVaultObject = function (obj) {
    return obj && obj.magic === C.MAGIC && obj.payload && obj.header;
  };

  C.serialize = (v) => JSON.stringify(v, null, 2);
  C.parse = (text) => {
    const o = JSON.parse(text);
    if (!C.isVaultObject(o)) throw new Error('This is not a valid .syco vault.');
    return o;
  };
})(window);