import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AssistantSettings,
  ChatMessage,
  OwnerBiometricRecord,
  UploadedFileRecord,
  UserProfile,
} from '../types/assistant';
import { DEFAULT_SETTINGS, normalizeSettings } from '../utils/assistantLogic';
import { clearLocalBiometricKey } from '../utils/biometricCrypto';

export const OWNER_BIOMETRIC_DOC_ID = 'owner_face';

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const userPath = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const providerId = user.providerData?.[0]?.providerId || 'password';
  const safeName = (user.displayName || user.email?.split('@')[0] || 'Aura User').slice(0, 100);
  const safeEmail = (user.email || 'user@example.com').slice(0, 254);
  const safePhoto = (user.photoURL || '').slice(0, 500);

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName: safeName,
        email: safeEmail,
        signInProvider: providerId.slice(0, 50),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (safePhoto) {
        payload.photoURL = safePhoto;
      }
      await setDoc(ref, payload);
      return {
        uid: user.uid,
        displayName: safeName,
        email: safeEmail,
        photoURL: safePhoto,
        signInProvider: providerId,
        emailVerified: user.emailVerified,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    }

    const data = snap.data();
    return {
      uid: user.uid,
      displayName: String(data.displayName || safeName),
      email: String(data.email || safeEmail),
      photoURL: String(data.photoURL || safePhoto),
      signInProvider: String(data.signInProvider || providerId),
      emailVerified: user.emailVerified,
      createdAt: toIsoString(data.createdAt),
      updatedAt: toIsoString(data.updatedAt),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
}

export async function updateUserProfileDoc(
  uid: string,
  updates: { displayName: string; photoURL?: string },
): Promise<void> {
  const path = `users/${uid}`;
  try {
    const ref = doc(db, 'users', uid);
    const payload: Record<string, unknown> = {
      displayName: updates.displayName.trim().slice(0, 100) || 'Aura User',
      updatedAt: serverTimestamp(),
    };
    if (updates.photoURL !== undefined) {
      payload.photoURL = updates.photoURL.slice(0, 500);
    }
    await updateDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

function buildSettingsFirestorePayload(uid: string, settings: AssistantSettings) {
  const s = normalizeSettings(settings);
  return {
    userId: uid,
    assistantName: s.assistantName,
    responseStyle: s.responseStyle,
    voiceName: s.voiceName,
    speechSpeed: s.speechSpeed,
    preferredLanguage: s.preferredLanguage,
    personalization: s.personalization,
    theme: s.theme,
    voiceOutputEnabled: s.voiceOutputEnabled,
    autoPlayVoice: s.autoPlayVoice,
    noiseSuppression: s.noiseSuppression,
    autoSendVoice: s.autoSendVoice,
    liveCaptions: s.liveCaptions,
    notificationsEnabled: s.notificationsEnabled,
    saveChatHistory: s.saveChatHistory,
    reducedMotion: s.reducedMotion,
    updatedAt: serverTimestamp(),
  };
}

export function subscribeUserSettings(
  uid: string,
  onSettings: (settings: AssistantSettings) => void,
): () => void {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onSettings(DEFAULT_SETTINGS);
        return;
      }
      const data = snap.data();
      onSettings(normalizeSettings(data as Partial<AssistantSettings>));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    },
  );
}

const settingsWriteQueue = new Map<string, Promise<void>>();
const knownSettingsDocExists = new Set<string>();

export async function saveUserSettingsDoc(
  uid: string,
  settings: AssistantSettings,
): Promise<void> {
  const path = `users/${uid}/settings/preferences`;
  const ref = doc(db, 'users', uid, 'settings', 'preferences');
  const prev = settingsWriteQueue.get(uid) ?? Promise.resolve();

  const nextWrite = prev
    .catch(() => {})
    .then(async () => {
      try {
        const payload = buildSettingsFirestorePayload(uid, settings);
        if (knownSettingsDocExists.has(uid)) {
          const { userId: _omit, ...updatePayload } = payload;
          await updateDoc(ref, updatePayload);
          return;
        }
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          await setDoc(ref, payload);
        } else {
          const { userId: _omit, ...updatePayload } = payload;
          await updateDoc(ref, updatePayload);
        }
        knownSettingsDocExists.add(uid);
      } catch (error) {
        knownSettingsDocExists.delete(uid);
        handleFirestoreError(error, OperationType.WRITE, path);
      }
    });

  settingsWriteQueue.set(uid, nextWrite);
  return nextWrite;
}

export function subscribeChatMessages(
  uid: string,
  onMessages: (messages: ChatMessage[]) => void,
): () => void {
  const path = `users/${uid}/messages`;
  const q = query(
    collection(db, 'users', uid, 'messages'),
    where('userId', '==', uid),
    orderBy('createdAt', 'asc'),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const items: ChatMessage[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          role: data.role === 'assistant' ? 'assistant' : 'user',
          content: String(data.content || ''),
          mode:
            data.mode === 'voice' || data.mode === 'live' ? data.mode : 'text',
          attachmentNames: Array.isArray(data.attachmentNames)
            ? data.attachmentNames.map(String)
            : [],
          createdAt: toIsoString(data.createdAt),
        };
      });
      onMessages(items);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function addChatMessageDoc(
  uid: string,
  msg: ChatMessage,
): Promise<void> {
  const path = `users/${uid}/messages/${msg.id}`;
  const ref = doc(db, 'users', uid, 'messages', msg.id);
  const attachmentNames = (msg.attachmentNames ?? [])
    .slice(0, 5)
    .map((n) => n.slice(0, 255));

  const payload: Record<string, unknown> = {
    id: msg.id,
    userId: uid,
    role: msg.role,
    content: msg.content.slice(0, 32000),
    mode: msg.mode,
    createdAt: serverTimestamp(),
  };
  if (attachmentNames.length > 0) {
    payload.attachmentNames = attachmentNames;
  }

  try {
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function clearChatMessagesDocs(uid: string): Promise<void> {
  const path = `users/${uid}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'messages'),
      where('userId', '==', uid),
    );
    const snap = await getDocs(q);
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function subscribeUploadedFiles(
  uid: string,
  onFiles: (files: UploadedFileRecord[]) => void,
): () => void {
  const path = `users/${uid}/files`;
  const q = query(
    collection(db, 'users', uid, 'files'),
    where('userId', '==', uid),
    orderBy('createdAt', 'desc'),
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const records: UploadedFileRecord[] = snapshot.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id || d.id),
          name: String(data.name || 'Document'),
          mimeType: String(data.mimeType || 'application/octet-stream'),
          size: Number(data.size || 0),
          createdAt: toIsoString(data.createdAt),
        };
      });
      onFiles(records);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    },
  );
}

export async function addUploadedFileDoc(
  uid: string,
  file: UploadedFileRecord,
): Promise<void> {
  const path = `users/${uid}/files/${file.id}`;
  const ref = doc(db, 'users', uid, 'files', file.id);
  try {
    await setDoc(ref, {
      id: file.id,
      userId: uid,
      name: file.name.slice(0, 255),
      mimeType: file.mimeType.slice(0, 128),
      size: Math.max(0, Math.min(25000000, Number(file.size || 0))),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteUploadedFileDoc(
  uid: string,
  fileId: string,
): Promise<void> {
  const path = `users/${uid}/files/${fileId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'files', fileId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function mapOwnerBiometricSnap(
  uid: string,
  data: Record<string, unknown>,
): OwnerBiometricRecord {
  return {
    id: String(data.id || OWNER_BIOMETRIC_DOC_ID),
    userId: String(data.userId || uid),
    ownerName: String(data.ownerName || 'Ansar Ullah'),
    enabled: Boolean(data.enabled),
    consentAccepted: Boolean(data.consentAccepted),
    consentTimestamp: String(data.consentTimestamp || ''),
    algorithm: String(data.algorithm || 'AES-GCM-256-FACENET128'),
    templateVersion: Number(data.templateVersion || 1),
    encryptedTemplate:
      typeof data.encryptedTemplate === 'string' ? data.encryptedTemplate : undefined,
    iv: typeof data.iv === 'string' ? data.iv : undefined,
    salt: typeof data.salt === 'string' ? data.salt : undefined,
    pinHash: typeof data.pinHash === 'string' ? data.pinHash : undefined,
    pinSalt: typeof data.pinSalt === 'string' ? data.pinSalt : undefined,
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

export function subscribeOwnerBiometric(
  uid: string,
  onRecord: (record: OwnerBiometricRecord | null) => void,
): () => void {
  const path = `users/${uid}/biometrics/${OWNER_BIOMETRIC_DOC_ID}`;
  const ref = doc(db, 'users', uid, 'biometrics', OWNER_BIOMETRIC_DOC_ID);

  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onRecord(null);
        return;
      }
      onRecord(mapOwnerBiometricSnap(uid, snap.data()));
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, path);
    },
  );
}

export async function saveOwnerBiometricTemplateDoc(
  uid: string,
  input: {
    ownerName: string;
    consentTimestamp: string;
    algorithm: string;
    encryptedTemplate: string;
    iv: string;
    salt: string;
  },
): Promise<void> {
  const path = `users/${uid}/biometrics/${OWNER_BIOMETRIC_DOC_ID}`;
  const ref = doc(db, 'users', uid, 'biometrics', OWNER_BIOMETRIC_DOC_ID);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: OWNER_BIOMETRIC_DOC_ID,
        userId: uid,
        ownerName: input.ownerName.slice(0, 100),
        enabled: true,
        consentAccepted: true,
        consentTimestamp: input.consentTimestamp.slice(0, 64),
        algorithm: input.algorithm.slice(0, 64),
        templateVersion: 1,
        encryptedTemplate: input.encryptedTemplate.slice(0, 16000),
        iv: input.iv.slice(0, 128),
        salt: input.salt.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        ownerName: input.ownerName.slice(0, 100),
        enabled: true,
        consentAccepted: true,
        consentTimestamp: input.consentTimestamp.slice(0, 64),
        algorithm: input.algorithm.slice(0, 64),
        templateVersion: 1,
        encryptedTemplate: input.encryptedTemplate.slice(0, 16000),
        iv: input.iv.slice(0, 128),
        salt: input.salt.slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function setOwnerBiometricEnabledDoc(
  uid: string,
  enabled: boolean,
): Promise<void> {
  const path = `users/${uid}/biometrics/${OWNER_BIOMETRIC_DOC_ID}`;
  const ref = doc(db, 'users', uid, 'biometrics', OWNER_BIOMETRIC_DOC_ID);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    await updateDoc(ref, {
      enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveOwnerBackupPinDoc(
  uid: string,
  pinHash: string,
  pinSalt: string,
): Promise<void> {
  const path = `users/${uid}/biometrics/${OWNER_BIOMETRIC_DOC_ID}`;
  const ref = doc(db, 'users', uid, 'biometrics', OWNER_BIOMETRIC_DOC_ID);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        id: OWNER_BIOMETRIC_DOC_ID,
        userId: uid,
        ownerName: 'Ansar Ullah',
        enabled: false,
        consentAccepted: false,
        consentTimestamp: '',
        algorithm: 'AES-GCM-256-FACENET128',
        templateVersion: 1,
        pinHash: pinHash.slice(0, 256),
        pinSalt: pinSalt.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        pinHash: pinHash.slice(0, 256),
        pinSalt: pinSalt.slice(0, 128),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteOwnerBiometricDoc(uid: string): Promise<void> {
  const path = `users/${uid}/biometrics/${OWNER_BIOMETRIC_DOC_ID}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'biometrics', OWNER_BIOMETRIC_DOC_ID));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  } finally {
    clearLocalBiometricKey(uid);
  }
}

export async function deleteAllUserAccountDocs(uid: string): Promise<void> {
  await clearChatMessagesDocs(uid);

  const filesPath = `users/${uid}/files`;
  try {
    const filesSnap = await getDocs(
      query(collection(db, 'users', uid, 'files'), where('userId', '==', uid)),
    );
    if (!filesSnap.empty) {
      const batch = writeBatch(db);
      filesSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, filesPath);
  }

  const biometricsPath = `users/${uid}/biometrics`;
  try {
    const bioSnap = await getDocs(
      query(collection(db, 'users', uid, 'biometrics'), where('userId', '==', uid)),
    );
    if (!bioSnap.empty) {
      const batch = writeBatch(db);
      bioSnap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, biometricsPath);
  } finally {
    clearLocalBiometricKey(uid);
  }

  try {
    await deleteDoc(doc(db, 'users', uid, 'settings', 'preferences'));
  } catch {
    // Settings doc might not exist
  }

  try {
    await deleteDoc(doc(db, 'users', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}
