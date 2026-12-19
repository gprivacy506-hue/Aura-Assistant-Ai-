export const OWNER_DISPLAY_NAME = 'Ansar';
export const OWNER_FULL_NAME = 'Ansar Ullah';
export const FACE_TEMPLATE_DIMENSION = 128;
export const FACE_MATCH_DISTANCE_THRESHOLD = 0.58;
export const MIN_FACE_DETECTION_SCORE = 0.45;
export const MIN_FACE_BOX_WIDTH_PX = 36;

export function euclideanDistance(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) {
    return Number.POSITIVE_INFINITY;
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Number(a[i]) - Number(b[i]);
    if (!Number.isFinite(d)) return Number.POSITIVE_INFINITY;
    sum += d * d;
  }
  return Math.sqrt(sum);
}

export function cosineSimilarity(
  a: ArrayLike<number>,
  b: ArrayLike<number>,
): number {
  if (!a || !b || a.length === 0 || a.length !== b.length) {
    return 0;
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = Number(a[i]);
    const vb = Number(b[i]);
    if (!Number.isFinite(va) || !Number.isFinite(vb)) return 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export interface FaceMatchEvaluation {
  matched: boolean;
  distance: number;
  similarity: number;
  confidenceLabel: 'verified' | 'uncertain' | 'mismatch';
  message: string;
}

export function evaluateFaceMatch(
  probeDescriptor: ArrayLike<number>,
  enrolledDescriptor: ArrayLike<number>,
  detectionScore = 1,
): FaceMatchEvaluation {
  if (
    !Number.isFinite(detectionScore) ||
    detectionScore < MIN_FACE_DETECTION_SCORE
  ) {
    return {
      matched: false,
      distance: Number.POSITIVE_INFINITY,
      similarity: 0,
      confidenceLabel: 'uncertain',
      message:
        'Identity could not be verified because face capture quality was insufficient. Try clearer lighting or use another verification method.',
    };
  }

  const distance = euclideanDistance(probeDescriptor, enrolledDescriptor);
  const similarity = Math.max(0, Math.min(1, cosineSimilarity(probeDescriptor, enrolledDescriptor)));

  if (!Number.isFinite(distance)) {
    return {
      matched: false,
      distance: Number.POSITIVE_INFINITY,
      similarity: 0,
      confidenceLabel: 'uncertain',
      message:
        'Identity could not be verified due to an invalid biometric comparison. Please try again or use your backup PIN.',
    };
  }

  if (distance <= FACE_MATCH_DISTANCE_THRESHOLD) {
    return {
      matched: true,
      distance,
      similarity,
      confidenceLabel: 'verified',
      message: `Welcome back, ${OWNER_DISPLAY_NAME}.`,
    };
  }

  const label = distance <= 0.68 ? 'uncertain' : 'mismatch';
  return {
    matched: false,
    distance,
    similarity,
    confidenceLabel: label,
    message:
      label === 'uncertain'
        ? 'Identity could not be verified with sufficient confidence. Try facing the camera in clearer lighting or verify using your backup PIN or account authentication.'
        : 'Identity could not be verified. The provided face did not match the registered owner template. Please try another verification method.',
  };
}
