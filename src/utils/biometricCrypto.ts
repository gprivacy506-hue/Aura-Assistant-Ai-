const BIOMETRIC_KEY_PREFIX = 'aura_owner_biometric_wrap_v1_';

function getCrypto(): Crypto {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) {
    return globalThis.crypto;
  }
  throw new Error('Web Crypto API is unavailable in this environment.');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getOrCreateWrappingSecret(uid: string, createIfMissing: boolean): string | null {
  if (typeof localStorage === 'undefined') {
    return null;
  }
  const storageKey = `${BIOMETRIC_KEY_PREFIX}${uid}`;
  let secret = localStorage.getItem(storageKey);
  if (!secret && createIfMissing) {
    const random = new Uint8Array(32);
    getCrypto().getRandomValues(random);
    secret = bytesToBase64(random);
    localStorage.setItem(storageKey, secret);
  }
  return secret;
}

export function clearLocalBiometricKey(uid: string): void {
  if (typeof localStorage === 'undefined' || !uid) return;
  localStorage.removeItem(`${BIOMETRIC_KEY_PREFIX}${uid}`);
}

async function deriveAesKey(uid: string, secret: string, salt: Uint8Array): Promise<CryptoKey> {
  const crypto = getCrypto();
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(`${uid}::${secret}::aura-owner-biometrics-v1`),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export interface EncryptedBiometricEnvelope {
  encryptedTemplate: string;
  iv: string;
  salt: string;
  algorithm: string;
}

export async function encryptFaceDescriptor(
  uid: string,
  descriptor: number[],
): Promise<EncryptedBiometricEnvelope> {
  const crypto = getCrypto();
  const secret = getOrCreateWrappingSecret(uid, true);
  if (!secret) {
    throw new Error('Secure local storage is unavailable to protect biometric keys.');
  }

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aesKey = await deriveAesKey(uid, secret, salt);

  const floatArray = new Float32Array(descriptor);
  const plaintextBytes = new Uint8Array(floatArray.buffer);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    aesKey,
    toArrayBuffer(plaintextBytes),
  );

  return {
    encryptedTemplate: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
    salt: bytesToBase64(salt),
    algorithm: 'AES-GCM-256-FACENET128',
  };
}

export async function decryptFaceDescriptor(
  uid: string,
  envelope: { encryptedTemplate?: string; iv?: string; salt?: string },
): Promise<Float32Array | null> {
  if (!envelope.encryptedTemplate || !envelope.iv || !envelope.salt) {
    return null;
  }
  const secret = getOrCreateWrappingSecret(uid, false);
  if (!secret) {
    return null;
  }

  try {
    const crypto = getCrypto();
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.encryptedTemplate);
    const aesKey = await deriveAesKey(uid, secret, salt);

    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(iv) },
      aesKey,
      toArrayBuffer(ciphertext),
    );
    return new Float32Array(plainBuffer);
  } catch {
    // Do not leak cryptographic details in logs or UI
    return null;
  }
}

export async function hashOwnerPin(
  pin: string,
  uid: string,
): Promise<{ pinHash: string; pinSalt: string }> {
  const cleanPin = pin.trim();
  if (!/^\d{4,8}$/.test(cleanPin)) {
    throw new Error('Backup PIN must be 4 to 8 digits.');
  }
  const crypto = getCrypto();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey(
    'raw',
    enc.encode(`${uid}::${cleanPin}`),
    { name: 'PBKDF2' },
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: 100_000,
      hash: 'SHA-256',
    },
    material,
    256,
  );
  return {
    pinHash: bytesToBase64(new Uint8Array(bits)),
    pinSalt: bytesToBase64(salt),
  };
}

export async function verifyOwnerPin(
  pin: string,
  uid: string,
  stored: { pinHash?: string; pinSalt?: string },
): Promise<boolean> {
  const cleanPin = pin.trim();
  if (!/^\d{4,8}$/.test(cleanPin) || !stored.pinHash || !stored.pinSalt) {
    return false;
  }
  try {
    const crypto = getCrypto();
    const salt = base64ToBytes(stored.pinSalt);
    const expected = base64ToBytes(stored.pinHash);
    const enc = new TextEncoder();
    const material = await crypto.subtle.importKey(
      'raw',
      enc.encode(`${uid}::${cleanPin}`),
      { name: 'PBKDF2' },
      false,
      ['deriveBits'],
    );
    const bits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        salt: toArrayBuffer(salt),
        iterations: 100_000,
        hash: 'SHA-256',
      },
      material,
      256,
    );
    const actual = new Uint8Array(bits);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) {
      diff |= actual[i] ^ expected[i];
    }
    return diff === 0;
  } catch {
    return false;
  }
}
