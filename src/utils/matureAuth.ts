import crypto from 'crypto';

const MATURE_GATE_SALT = 'aura_mature_gate_v1_salt';
const DEFAULT_MATURE_PIN_SCRYPT_HEX =
  '50fd0742a143f7cd3a34b25df6e3f075ca0cb3d7efa3d513514cc1371687f972';

const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

function getSigningKey(): string {
  const configured = (process.env.MATURE_SESSION_SECRET || '').trim();
  return configured || EPHEMERAL_SIGNING_KEY;
}

export function verifyMatureModesPin(candidatePin: unknown): boolean {
  if (typeof candidatePin !== 'string') return false;
  const trimmed = candidatePin.trim();
  if (!/^\d{4,12}$/.test(trimmed)) return false;

  const envPin = (process.env.MATURE_MODES_PIN || '').trim();
  if (envPin) {
    const a = crypto.createHash('sha256').update(trimmed).digest();
    const b = crypto.createHash('sha256').update(envPin).digest();
    return crypto.timingSafeEqual(a, b);
  }

  const candidateDigest = crypto.scryptSync(trimmed, MATURE_GATE_SALT, 32);
  const expectedDigest = Buffer.from(DEFAULT_MATURE_PIN_SCRYPT_HEX, 'hex');
  if (candidateDigest.length !== expectedDigest.length) return false;
  return crypto.timingSafeEqual(candidateDigest, expectedDigest);
}

export function issueMatureUnlockToken(ttlMs = 12 * 60 * 60 * 1000): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Date.now() + ttlMs;
  const nonce = crypto.randomBytes(12).toString('hex');
  const payload = `${expiresAt}.${nonce}`;
  const sig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payload)
    .digest('hex');
  return {
    token: `${payload}.${sig}`,
    expiresAt,
  };
}

export function verifyMatureUnlockToken(token?: unknown): boolean {
  if (typeof token !== 'string') return false;
  const parts = token.trim().split('.');
  if (parts.length !== 3) return false;

  const [expStr, nonce, providedSig] = parts;
  if (!expStr || !nonce || !/^[0-9a-f]{64}$/i.test(providedSig)) {
    return false;
  }

  const expiresAt = Number(expStr);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    return false;
  }

  const payload = `${expStr}.${nonce}`;
  const expectedSig = crypto
    .createHmac('sha256', getSigningKey())
    .update(payload)
    .digest('hex');

  const a = Buffer.from(providedSig, 'hex');
  const b = Buffer.from(expectedSig, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
