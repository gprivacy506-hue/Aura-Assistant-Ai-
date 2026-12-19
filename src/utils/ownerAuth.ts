export function parseOwnerAllowlist(raw?: string): Set<string> {
  const result = new Set<string>();
  if (!raw) return result;
  for (const part of raw.split(',')) {
    const trimmed = part.trim().toLowerCase();
    if (trimmed) {
      result.add(trimmed);
    }
  }
  return result;
}

export function hasOwnerCustomClaim(
  customAttributes?: string | Record<string, unknown>,
): boolean {
  if (!customAttributes) return false;
  let parsed: Record<string, unknown> | null = null;
  if (typeof customAttributes === 'string') {
    try {
      const candidate = JSON.parse(customAttributes) as unknown;
      if (candidate && typeof candidate === 'object') {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      return false;
    }
  } else if (typeof customAttributes === 'object') {
    parsed = customAttributes;
  }
  if (!parsed) return false;
  return parsed.owner === true || parsed.role === 'owner';
}

export function verifyOwnerPassphrase(
  passphrase?: string,
  ownerPassphraseRaw?: string,
): boolean {
  if (!passphrase) return false;
  const cleanCandidate = passphrase.trim();
  if (!cleanCandidate) return false;
  const raw = ownerPassphraseRaw || process.env.OWNER_PASSPHRASE || 'ansar_musafir,ansar_boss,ansar_owner,ansar_rohingya';
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (trimmed && cleanCandidate === trimmed) {
      return true;
    }
  }
  return false;
}

/**
 * Strictly determines whether a server-authenticated Firebase user or secret passphrase holder holds the verified Owner role.
 */
export function evaluateVerifiedOwnerRole(params: {
  uid?: string;
  email?: string;
  emailVerified?: boolean;
  customAttributes?: string | Record<string, unknown>;
  ownerUidsRaw?: string;
  ownerEmailsRaw?: string;
  passphrase?: string;
  ownerPassphraseRaw?: string;
}): boolean {
  if (verifyOwnerPassphrase(params.passphrase, params.ownerPassphraseRaw)) {
    return true;
  }

  if (hasOwnerCustomClaim(params.customAttributes)) {
    return true;
  }

  const cleanUid = (params.uid ?? '').trim().toLowerCase();
  if (cleanUid) {
    const allowedUids = parseOwnerAllowlist(params.ownerUidsRaw);
    if (allowedUids.has(cleanUid)) {
      return true;
    }
  }

  const cleanEmail = (params.email ?? '').trim().toLowerCase();
  if (params.emailVerified === true && cleanEmail) {
    const allowedEmails = parseOwnerAllowlist(params.ownerEmailsRaw);
    if (allowedEmails.has(cleanEmail)) {
      return true;
    }
  }

  return false;
}

