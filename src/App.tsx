import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  linkWithPopup,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';
import {
  addChatMessageDoc,
  addUploadedFileDoc,
  clearChatMessagesDocs,
  deleteAllUserAccountDocs,
  deleteOwnerBiometricDoc,
  deleteUploadedFileDoc,
  ensureUserProfile,
  OWNER_BIOMETRIC_DOC_ID,
  saveOwnerBackupPinDoc,
  saveOwnerBiometricTemplateDoc,
  saveUserSettingsDoc,
  setOwnerBiometricEnabledDoc,
  subscribeChatMessages,
  subscribeOwnerBiometric,
  subscribeUploadedFiles,
  subscribeUserSettings,
  updateUserProfileDoc,
} from './lib/firestoreStore';
import type {
  ActiveScreen,
  AssistantSettings,
  ChatAttachment,
  ChatMessage,
  OwnerBiometricRecord,
  OwnerVerificationResult,
  UploadedFileRecord,
  UserProfile,
  VoiceName,
} from './types/assistant';
import { clearLocalBiometricKey } from './utils/biometricCrypto';
import {
  buildTtsVoiceStyle,
  DEFAULT_SETTINGS,
  normalizeSettings,
} from './utils/assistantLogic';
import {
  speakWithBrowserSpeech,
  stopBrowserSpeech,
} from './utils/audioClient';
import { Camera, ExternalLink, Mic, ShieldCheck, X } from 'lucide-react';
import {
  getMediaPermissionsSnapshot,
  queryMediaPermissions,
  requestMediaPermissionsFast,
  subscribeMediaPermissions,
  type MediaPermissionsSnapshot,
} from './utils/mediaPermissions';
import { HomeScreen, type LiveSessionControls, type LiveSessionStatus } from './components/HomeScreen';
import { FloatingLiveCallBar } from './components/FloatingLiveCallBar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { getAuraMode } from './data/modes';
import type { BeforeInstallPromptEvent } from './types/pwa';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen })),
);
const SettingsScreen = lazy(() =>
  import('./components/SettingsScreen').then((m) => ({ default: m.SettingsScreen })),
);
const ProfileScreen = lazy(() =>
  import('./components/ProfileScreen').then((m) => ({ default: m.ProfileScreen })),
);
const MatureModePinModal = lazy(() =>
  import('./components/MatureModePinModal').then((m) => ({ default: m.MatureModePinModal })),
);
const PrivacyScreen = lazy(() =>
  import('./components/PrivacyScreen').then((m) => ({ default: m.PrivacyScreen })),
);
const VideoStudioScreen = lazy(() =>
  import('./features/video-studio/VideoStudioScreen').then((m) => ({
    default: m.VideoStudioScreen,
  })),
);

const DEMO_STORAGE_KEYS = {
  profile: 'aura_demo_profile',
  settings: 'aura_demo_settings',
  messages: 'aura_demo_messages',
  files: 'aura_demo_files',
  biometric: 'aura_demo_owner_biometric_v1',
};

function createDemoProfile(): UserProfile {
  const now = new Date().toISOString();
  return {
    uid: 'demo_user_local',
    displayName: 'Alex Rivera',
    email: 'alex.rivera@example.com',
    photoURL: '',
    signInProvider: 'demo',
    emailVerified: true,
    isDemo: true,
    createdAt: now,
    updatedAt: now,
  };
}

function mapFirebaseAuthError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code: unknown }).code)
      : '';
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Incorrect email or password. Please check your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Try signing in instead.';
    case 'auth/weak-password':
      return 'Password should be at least 6 characters long.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few moments and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before finishing.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication > Sign-in method > Email/Password). You can use Continue with Google or Demo Workspace right now.';
    case 'auth/requires-recent-login':
      return 'For security, please log out and sign back in before completing this action.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed.';
  }
}

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [settings, setSettings] = useState<AssistantSettings>(DEFAULT_SETTINGS);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [privateMessages, setPrivateMessages] = useState<ChatMessage[]>([]);

  const handlePersistPrivateMessage = useCallback(async (msg: ChatMessage) => {
    setPrivateMessages((prev) => {
      const next = [...prev.filter((m) => m.id !== msg.id), msg];
      try {
        const key = firebaseUser ? `aura_private_messages_${firebaseUser.uid}` : 'aura_demo_private_messages';
        const light = next.slice(-60).map((item) => ({
          ...item,
          attachments: undefined,
        }));
        localStorage.setItem(key, JSON.stringify(light));
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  }, [firebaseUser]);

  useEffect(() => {
    const key = firebaseUser ? `aura_private_messages_${firebaseUser.uid}` : 'aura_demo_private_messages';
    try {
      const saved = localStorage.getItem(key);
      setPrivateMessages(saved ? (JSON.parse(saved) as ChatMessage[]) : []);
    } catch {
      setPrivateMessages([]);
    }
  }, [firebaseUser]);
  const [uploadedFiles, setUploadedFiles] = useState<UploadedFileRecord[]>([]);
  const [ownerBiometric, setOwnerBiometric] = useState<OwnerBiometricRecord | null>(null);
  const [verifiedOwner, setVerifiedOwner] = useState<{
    ownerName: string;
    method: 'face' | 'pin' | 'account';
    verifiedAt: string;
  } | null>(null);
  const [activeScreen, setActiveScreen] = useState<ActiveScreen>('home');
  const [liveSessionStatus, setLiveSessionStatus] = useState<LiveSessionStatus>({
    isActive: false,
    state: 'disconnected',
    isMuted: false,
    speakingTts: false,
  });
  const liveControlsRef = useRef<LiveSessionControls | null>(null);
  const [mediaPerms, setMediaPerms] = useState<MediaPermissionsSnapshot>(() =>
    getMediaPermissionsSnapshot(),
  );
  const [permBannerDismissed, setPermBannerDismissed] = useState(false);
  const [permGuideOpen, setPermGuideOpen] = useState(false);
  const [matureUnlockToken, setMatureUnlockToken] = useState<string | null>(null);
  const matureUnlockTokenRef = useRef<string | null>(null);
  const [pendingMatureModeId, setPendingMatureModeId] = useState<string | null>(null);
  const lastLocalSettingsWriteAtRef = useRef<number>(0);

  useEffect(() => {
    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => setInstallPrompt(null);

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!installPrompt) {
      return;
    }
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
  };

  useEffect(() => {
    matureUnlockTokenRef.current = matureUnlockToken;
  }, [matureUnlockToken]);

  // Read-only permission status sync on mount (never calls getUserMedia without an explicit tap)
  useEffect(() => {
    const unsub = subscribeMediaPermissions((next) => {
      setMediaPerms(next);
    });
    void queryMediaPermissions();
    return () => {
      unsub();
    };
  }, []);

  // If user disables background voice, cleanly stop the call on leaving the home screen
  useEffect(() => {
    if (activeScreen !== 'home' && settings.backgroundVoiceEnabled === false) {
      if (liveSessionStatus.isActive) {
        void liveControlsRef.current?.stopLive();
      }
      if (liveSessionStatus.speakingTts) {
        liveControlsRef.current?.stopTts();
      }
    }
  }, [
    activeScreen,
    settings.backgroundVoiceEnabled,
    liveSessionStatus.isActive,
    liveSessionStatus.speakingTts,
  ]);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewCacheRef = useRef<Map<string, { bytes: Uint8Array; mimeType: string }>>(new Map());

  const effectiveTheme = 'dark' as const;

  // Lock `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('dark');
    root.style.colorScheme = 'dark';
  }, []);

  // Enter demo mode helper (used by ?autostart=1 or Demo button)
  const enterDemoMode = useCallback(() => {
    void queryMediaPermissions();
    try {
      const savedProfile = localStorage.getItem(DEMO_STORAGE_KEYS.profile);
      const savedSettings = localStorage.getItem(DEMO_STORAGE_KEYS.settings);
      const savedMessages = localStorage.getItem(DEMO_STORAGE_KEYS.messages);
      const savedFiles = localStorage.getItem(DEMO_STORAGE_KEYS.files);
      const savedBiometric = localStorage.getItem(DEMO_STORAGE_KEYS.biometric);

      setProfile(savedProfile ? (JSON.parse(savedProfile) as UserProfile) : createDemoProfile());
      const parsedDemoSettings = savedSettings
        ? normalizeSettings(JSON.parse(savedSettings) as Partial<AssistantSettings>)
        : DEFAULT_SETTINGS;
      const safeDemoSettings =
        getAuraMode(parsedDemoSettings.assistantMode).mature && !matureUnlockTokenRef.current
          ? { ...parsedDemoSettings, assistantMode: 'Assistant' }
          : parsedDemoSettings;
      setSettings(safeDemoSettings);
      setMessages(savedMessages ? (JSON.parse(savedMessages) as ChatMessage[]) : []);
      setUploadedFiles(savedFiles ? (JSON.parse(savedFiles) as UploadedFileRecord[]) : []);
      setOwnerBiometric(
        savedBiometric ? (JSON.parse(savedBiometric) as OwnerBiometricRecord) : null,
      );
    } catch {
      setProfile(createDemoProfile());
      setSettings(DEFAULT_SETTINGS);
      setMessages([]);
      setUploadedFiles([]);
      setOwnerBiometric(null);
    }
    setVerifiedOwner(null);
    setActiveScreen('home');
    setAuthReady(true);
  }, []);

  // Auth state listener + ?autostart=1 check (non-blocking initial render)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const autostart = params.get('autostart') === '1';

    const unsub = onAuthStateChanged(auth, (user) => {
      if (user) {
        setFirebaseUser(user);
        const fallbackProfile: UserProfile = {
          uid: user.uid,
          displayName: user.displayName || user.email?.split('@')[0] || 'User',
          email: user.email || '',
          photoURL: user.photoURL || '',
          signInProvider: user.providerData?.[0]?.providerId || 'password',
          emailVerified: user.emailVerified,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        };

        // Render immediately without waiting for network roundtrips
        setProfile((prev) => (prev?.uid === user.uid ? prev : fallbackProfile));
        setAuthReady(true);

        // Hydrate Firestore profile & owner role seamlessly in background
        void Promise.allSettled([
          ensureUserProfile(user),
          (async () => {
            const token = await user.getIdToken();
            const res = await fetch('/api/auth/session-context', {
              headers: { Authorization: `Bearer ${token}` },
            });
            if (!res.ok) return null;
            return (await res.json()) as {
              isVerifiedOwner?: boolean;
              role?: 'owner' | 'user';
            };
          })(),
        ]).then(([profileRes, ctxRes]) => {
          if (auth.currentUser?.uid !== user.uid) return;
          let syncedProfile =
            profileRes.status === 'fulfilled' ? profileRes.value : fallbackProfile;
          if (ctxRes.status === 'fulfilled' && ctxRes.value) {
            syncedProfile = {
              ...syncedProfile,
              isVerifiedOwner: ctxRes.value.isVerifiedOwner === true,
              role: ctxRes.value.role === 'owner' ? 'owner' : 'user',
            };
          }
          setProfile(syncedProfile);
        });
      } else {
        setFirebaseUser(null);
        if (autostart) {
          enterDemoMode();
        } else {
          setProfile((prev) => (prev?.isDemo ? prev : null));
          setAuthReady(true);
        }
      }
    });

    return () => unsub();
  }, [enterDemoMode]);

  // Firestore real-time subscriptions + fast per-user local mirror when authenticated with Firebase
  useEffect(() => {
    if (!firebaseUser) return;
    const uid = firebaseUser.uid;
    const modeStorageKey = `aura_mode_prefs_${uid}`;
    const settingsStorageKey = `aura_settings_${uid}`;

    const readSavedModePrefs = (): { assistantMode?: string; customModePrompt?: string } => {
      try {
        const raw = localStorage.getItem(modeStorageKey);
        return raw ? (JSON.parse(raw) as { assistantMode?: string; customModePrompt?: string }) : {};
      } catch {
        return {};
      }
    };

    const readLocalSettingsMirror = (): Partial<AssistantSettings> | null => {
      try {
        const raw = localStorage.getItem(settingsStorageKey);
        return raw ? (JSON.parse(raw) as Partial<AssistantSettings>) : null;
      } catch {
        return null;
      }
    };

    const initialMirror = readLocalSettingsMirror();
    if (initialMirror) {
      const savedMode = readSavedModePrefs();
      const restored = normalizeSettings({
        ...initialMirror,
        ...(savedMode.assistantMode ? { assistantMode: savedMode.assistantMode } : {}),
        ...(savedMode.customModePrompt !== undefined
          ? { customModePrompt: savedMode.customModePrompt }
          : {}),
      });
      if (getAuraMode(restored.assistantMode).mature && !matureUnlockTokenRef.current) {
        restored.assistantMode = 'Assistant';
      }
      setSettings(restored);
    }

    const unsubSettings = subscribeUserSettings(uid, (next) => {
      if (Date.now() - lastLocalSettingsWriteAtRef.current < 2500) {
        return;
      }
      const savedMode = readSavedModePrefs();
      const localMirror = readLocalSettingsMirror();
      const merged = normalizeSettings({
        ...next,
        ...(localMirror?.liveInterruptionSensitivity
          ? { liveInterruptionSensitivity: localMirror.liveInterruptionSensitivity }
          : {}),
        ...(localMirror?.backgroundVoiceEnabled !== undefined
          ? { backgroundVoiceEnabled: localMirror.backgroundVoiceEnabled }
          : {}),
        ...(localMirror?.compactDensity !== undefined
          ? { compactDensity: localMirror.compactDensity }
          : {}),
        ...(localMirror?.orbIntensity ? { orbIntensity: localMirror.orbIntensity } : {}),
        ...(localMirror?.largeTouchControls !== undefined
          ? { largeTouchControls: localMirror.largeTouchControls }
          : {}),
        ...(localMirror?.appLockEnabled !== undefined
          ? { appLockEnabled: localMirror.appLockEnabled }
          : {}),
        ...(savedMode.assistantMode ? { assistantMode: savedMode.assistantMode } : {}),
        ...(savedMode.customModePrompt !== undefined
          ? { customModePrompt: savedMode.customModePrompt }
          : {}),
      });
      if (getAuraMode(merged.assistantMode).mature && !matureUnlockTokenRef.current) {
        merged.assistantMode = 'Assistant';
      }
      try {
        localStorage.setItem(settingsStorageKey, JSON.stringify(merged));
      } catch {
        // Ignore storage quota errors
      }
      setSettings(merged);
    });
    const unsubMessages = subscribeChatMessages(uid, (next) => setMessages(next));
    const unsubFiles = subscribeUploadedFiles(uid, (next) => setUploadedFiles(next));
    const unsubBiometric = subscribeOwnerBiometric(uid, (next) =>
      setOwnerBiometric(next),
    );
    return () => {
      unsubSettings();
      unsubMessages();
      unsubFiles();
      unsubBiometric();
    };
  }, [firebaseUser]);

  // Auth Actions
  const handleSignInEmail = async (email: string, password: string) => {
    try {
      await signInWithEmailAndPassword(auth, email, password);
      setActiveScreen('home');
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const handleSignUpEmail = async (
    displayName: string,
    email: string,
    password: string,
  ) => {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName });
      const loaded = await ensureUserProfile(cred.user);
      setProfile({ ...loaded, displayName });
      setActiveScreen('home');
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const handleSignInGoogle = async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      setActiveScreen('home');
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const handleResetPassword = async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  // Profile & Account Actions
  const handleUpdateProfile = async (updates: {
    displayName: string;
    photoURL?: string;
  }) => {
    if (!profile) return;
    if (profile.isDemo) {
      const next: UserProfile = {
        ...profile,
        displayName: updates.displayName,
        photoURL: updates.photoURL ?? profile.photoURL,
        updatedAt: new Date().toISOString(),
      };
      setProfile(next);
      localStorage.setItem(DEMO_STORAGE_KEYS.profile, JSON.stringify(next));
      return;
    }

    if (firebaseUser) {
      await updateProfile(firebaseUser, {
        displayName: updates.displayName,
        photoURL: updates.photoURL || undefined,
      });
      await updateUserProfileDoc(firebaseUser.uid, updates);
      setProfile((prev) =>
        prev
          ? {
              ...prev,
              displayName: updates.displayName,
              photoURL: updates.photoURL ?? prev.photoURL,
            }
          : prev,
      );
    }
  };

  const handleChangePassword = async (
    currentPassword: string,
    newPassword: string,
  ) => {
    if (profile?.isDemo) {
      return;
    }
    if (!firebaseUser) return;
    try {
      if (currentPassword && firebaseUser.email) {
        const credential = EmailAuthProvider.credential(
          firebaseUser.email,
          currentPassword,
        );
        await reauthenticateWithCredential(firebaseUser, credential);
      }
      await updatePassword(firebaseUser, newPassword);
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const handleLinkGoogle = async () => {
    if (!firebaseUser) return;
    try {
      await linkWithPopup(firebaseUser, googleProvider);
      await updateUserProfileDoc(firebaseUser.uid, {
        displayName: firebaseUser.displayName || profile?.displayName || 'User',
      });
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const handleLogout = async () => {
    matureUnlockTokenRef.current = null;
    setMatureUnlockToken(null);
    setPendingMatureModeId(null);
    if (profile?.isDemo) {
      setProfile(null);
      setMessages([]);
      setUploadedFiles([]);
      setOwnerBiometric(null);
      setVerifiedOwner(null);
      setActiveScreen('home');
      return;
    }
    await signOut(auth);
    setProfile(null);
    setMessages([]);
    setUploadedFiles([]);
    setOwnerBiometric(null);
    setVerifiedOwner(null);
    setActiveScreen('home');
  };

  const handleDeleteAccount = async () => {
    if (profile?.isDemo) {
      clearLocalBiometricKey(profile.uid);
      Object.values(DEMO_STORAGE_KEYS).forEach((k) => localStorage.removeItem(k));
      setProfile(null);
      setMessages([]);
      setUploadedFiles([]);
      setOwnerBiometric(null);
      setVerifiedOwner(null);
      setActiveScreen('home');
      return;
    }
    if (!firebaseUser) return;
    try {
      await deleteAllUserAccountDocs(firebaseUser.uid);
      await deleteUser(firebaseUser);
      setProfile(null);
      setMessages([]);
      setUploadedFiles([]);
      setOwnerBiometric(null);
      setVerifiedOwner(null);
      setActiveScreen('home');
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const handleGetIdToken = useCallback(async (): Promise<string | null> => {
    if (!firebaseUser) return null;
    try {
      return await firebaseUser.getIdToken();
    } catch {
      return null;
    }
  }, [firebaseUser]);

  // Owner Recognition & Biometric Controls
  const handleSaveOwnerBiometricTemplate = async (input: {
    ownerName: string;
    consentTimestamp: string;
    algorithm: string;
    encryptedTemplate: string;
    iv: string;
    salt: string;
  }) => {
    if (!profile) return;
    if (profile.isDemo) {
      const now = new Date().toISOString();
      const next: OwnerBiometricRecord = {
        id: OWNER_BIOMETRIC_DOC_ID,
        userId: profile.uid,
        ownerName: input.ownerName,
        enabled: true,
        consentAccepted: true,
        consentTimestamp: input.consentTimestamp,
        algorithm: input.algorithm,
        templateVersion: 1,
        encryptedTemplate: input.encryptedTemplate,
        iv: input.iv,
        salt: input.salt,
        pinHash: ownerBiometric?.pinHash,
        pinSalt: ownerBiometric?.pinSalt,
        createdAt: ownerBiometric?.createdAt ?? now,
        updatedAt: now,
      };
      setOwnerBiometric(next);
      localStorage.setItem(DEMO_STORAGE_KEYS.biometric, JSON.stringify(next));
      return;
    }
    if (firebaseUser) {
      await saveOwnerBiometricTemplateDoc(firebaseUser.uid, input);
    }
  };

  const handleToggleOwnerBiometricEnabled = async (enabled: boolean) => {
    if (!profile) return;
    if (profile.isDemo) {
      if (!ownerBiometric) return;
      const next: OwnerBiometricRecord = {
        ...ownerBiometric,
        enabled,
        updatedAt: new Date().toISOString(),
      };
      setOwnerBiometric(next);
      localStorage.setItem(DEMO_STORAGE_KEYS.biometric, JSON.stringify(next));
      if (!enabled && verifiedOwner?.method === 'face') {
        setVerifiedOwner(null);
      }
      return;
    }
    if (firebaseUser) {
      await setOwnerBiometricEnabledDoc(firebaseUser.uid, enabled);
      if (!enabled && verifiedOwner?.method === 'face') {
        setVerifiedOwner(null);
      }
    }
  };

  const handleSaveOwnerBackupPin = async (pinHash: string, pinSalt: string) => {
    if (!profile) return;
    if (profile.isDemo) {
      const now = new Date().toISOString();
      const next: OwnerBiometricRecord = {
        id: OWNER_BIOMETRIC_DOC_ID,
        userId: profile.uid,
        ownerName: ownerBiometric?.ownerName ?? 'Ansar Ullah',
        enabled: ownerBiometric?.enabled ?? false,
        consentAccepted: ownerBiometric?.consentAccepted ?? false,
        consentTimestamp: ownerBiometric?.consentTimestamp ?? '',
        algorithm: ownerBiometric?.algorithm ?? 'AES-GCM-256-FACENET128',
        templateVersion: ownerBiometric?.templateVersion ?? 1,
        encryptedTemplate: ownerBiometric?.encryptedTemplate,
        iv: ownerBiometric?.iv,
        salt: ownerBiometric?.salt,
        pinHash,
        pinSalt,
        createdAt: ownerBiometric?.createdAt ?? now,
        updatedAt: now,
      };
      setOwnerBiometric(next);
      localStorage.setItem(DEMO_STORAGE_KEYS.biometric, JSON.stringify(next));
      return;
    }
    if (firebaseUser) {
      await saveOwnerBackupPinDoc(firebaseUser.uid, pinHash, pinSalt);
    }
  };

  const handleDeleteOwnerBiometric = async () => {
    if (!profile) return;
    if (profile.isDemo) {
      clearLocalBiometricKey(profile.uid);
      localStorage.removeItem(DEMO_STORAGE_KEYS.biometric);
      setOwnerBiometric(null);
      setVerifiedOwner(null);
      return;
    }
    if (firebaseUser) {
      await deleteOwnerBiometricDoc(firebaseUser.uid);
      setOwnerBiometric(null);
      setVerifiedOwner(null);
    }
  };

  const handleOwnerVerified = (
    result: Extract<OwnerVerificationResult, { verified: true }>,
  ) => {
    setVerifiedOwner({
      ownerName: result.ownerName,
      method: result.method,
      verifiedAt: new Date().toISOString(),
    });
  };

  // Settings, Messages, & File Records
  const handleUpdateSettings = (patch: Partial<AssistantSettings>) => {
    setSettings((prev) => {
      const next = normalizeSettings({ ...prev, ...patch });
      if (profile?.isDemo) {
        localStorage.setItem(DEMO_STORAGE_KEYS.settings, JSON.stringify(next));
      } else if (firebaseUser) {
        lastLocalSettingsWriteAtRef.current = Date.now();
        try {
          localStorage.setItem(`aura_settings_${firebaseUser.uid}`, JSON.stringify(next));
        } catch {
          // Ignore localStorage quota errors
        }
        if (patch.assistantMode !== undefined || patch.customModePrompt !== undefined) {
          try {
            localStorage.setItem(
              `aura_mode_prefs_${firebaseUser.uid}`,
              JSON.stringify({
                assistantMode: next.assistantMode,
                customModePrompt: next.customModePrompt,
              }),
            );
          } catch {
            // Ignore localStorage quota errors
          }
        }
        const patchKeys = Object.keys(patch).filter(
          (k) => k !== 'assistantMode' && k !== 'customModePrompt',
        );
        if (patchKeys.length > 0) {
          void saveUserSettingsDoc(firebaseUser.uid, next);
        }
      }
      return next;
    });
  };

  const handleSelectPersonaMode = (modeId: string) => {
    const modeObj = getAuraMode(modeId);
    if (modeObj.mature && !matureUnlockTokenRef.current) {
      setPendingMatureModeId(modeObj.id);
      return;
    }
    handleUpdateSettings({ assistantMode: modeObj.id });
  };

  const handleLockMatureModes = () => {
    matureUnlockTokenRef.current = null;
    setMatureUnlockToken(null);
    setPendingMatureModeId(null);
    if (getAuraMode(settings.assistantMode).mature) {
      handleUpdateSettings({ assistantMode: 'Assistant' });
    }
  };

  const handlePersistMessage = useCallback(
    async (msg: ChatMessage) => {
      const shouldSave = settings.saveChatHistory;
      if (profile?.isDemo) {
        setMessages((prev) => {
          const next = [...prev, msg];
          if (shouldSave) {
            // Strip large base64 data before storing in localStorage
            const light = next.map((item) => ({
              ...item,
              attachments: undefined,
            }));
            try {
              localStorage.setItem(DEMO_STORAGE_KEYS.messages, JSON.stringify(light));
            } catch {
              // Ignore quota errors in localStorage
            }
          }
          return next;
        });
        return;
      }

      if (firebaseUser) {
        if (shouldSave) {
          await addChatMessageDoc(firebaseUser.uid, msg);
        } else {
          setMessages((prev) => [...prev, msg]);
        }
      }
    },
    [firebaseUser, profile?.isDemo, settings.saveChatHistory],
  );

  const handleRecordUploadedFile = useCallback(
    async (att: ChatAttachment) => {
      const record: UploadedFileRecord = {
        id: `file_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: att.name,
        mimeType: att.mimeType,
        size: att.size,
        createdAt: new Date().toISOString(),
      };
      if (profile?.isDemo) {
        setUploadedFiles((prev) => {
          const next = [record, ...prev];
          localStorage.setItem(DEMO_STORAGE_KEYS.files, JSON.stringify(next));
          return next;
        });
        return;
      }
      if (firebaseUser) {
        await addUploadedFileDoc(firebaseUser.uid, record);
      }
    },
    [firebaseUser, profile?.isDemo],
  );

  const handleClearHistory = async () => {
    if (profile?.isDemo) {
      setMessages([]);
      localStorage.removeItem(DEMO_STORAGE_KEYS.messages);
      return;
    }
    if (firebaseUser) {
      await clearChatMessagesDocs(firebaseUser.uid);
    }
  };

  const handleDeleteFile = async (fileId: string) => {
    if (profile?.isDemo) {
      setUploadedFiles((prev) => {
        const next = prev.filter((f) => f.id !== fileId);
        localStorage.setItem(DEMO_STORAGE_KEYS.files, JSON.stringify(next));
        return next;
      });
      return;
    }
    if (firebaseUser) {
      await deleteUploadedFileDoc(firebaseUser.uid, fileId);
    }
  };

  const handleClearCache = () => {
    try {
      sessionStorage.clear();
    } catch {
      // Ignore
    }
  };

  const handlePreviewVoice = async (voice: VoiceName) => {
    const lang = settings.preferredLanguage;
    let previewText = `Hello, I am ${settings.assistantName}. Ready whenever you are.`;
    let langCode = 'en-US';

    if (lang === 'Hindi') {
      previewText = `नमस्ते, मैं ${settings.assistantName} हूँ। जब भी आप चाहें, मैं तैयार हूँ।`;
      langCode = 'hi-IN';
    } else if (lang === 'Bangla') {
      previewText = `নমস্কার, আমি ${settings.assistantName}। আপনি যখনই প্রস্তুত, আমি তৈরি।`;
      langCode = 'bn-IN';
    }

    const rate = settings.speechSpeed || 1.0;
    const style = buildTtsVoiceStyle({ ...settings, voiceName: voice });

    const playBrowserFallback = () =>
      new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const started = speakWithBrowserSpeech(previewText, {
          rate,
          lang: langCode,
          onEnd: finish,
          onError: finish,
        });
        if (!started) {
          finish();
          return;
        }
        window.setTimeout(finish, 5000);
      });

    try {
      previewAudioRef.current?.pause();
      stopBrowserSpeech();

      const cacheKey = `${voice}::${langCode}::${style}::${previewText}`;
      let entry = previewCacheRef.current.get(cacheKey);

      if (!entry && typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: previewText,
              voiceName: voice,
              style,
              language: lang,
            }),
          });
          const data = (await res.json().catch(() => ({}))) as {
            audioBase64?: string;
            mimeType?: string;
            voiceName?: string;
            error?: string;
            code?: string;
          };

          if (res.ok && data.audioBase64) {
            const binary = atob(data.audioBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            if (bytes.byteLength >= 44) {
              entry = { bytes, mimeType: data.mimeType || 'audio/wav' };
              previewCacheRef.current.set(cacheKey, entry);
            }
          }
        } catch (fetchErr) {
          console.warn('[TTSPreview] Cloud fetch failed, using browser fallback:', fetchErr);
        }
      }

      if (!entry) {
        await playBrowserFallback();
        return;
      }

      const copy = new Uint8Array(entry.bytes.byteLength);
      copy.set(entry.bytes);
      const url = URL.createObjectURL(new Blob([copy.buffer], { type: entry.mimeType }));
      const audio = new Audio(url);
      audio.playbackRate = rate;
      previewAudioRef.current = audio;

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          URL.revokeObjectURL(url);
          if (previewAudioRef.current === audio) {
            previewAudioRef.current = null;
          }
          resolve();
        };

        const timeoutId = window.setTimeout(finish, 8000);
        audio.onended = () => {
          window.clearTimeout(timeoutId);
          finish();
        };
        audio.onerror = () => {
          window.clearTimeout(timeoutId);
          void playBrowserFallback().then(finish);
        };
        audio.onpause = () => {
          if (!audio.ended) {
            window.clearTimeout(timeoutId);
            finish();
          }
        };

        audio.play().catch((playErr) => {
          window.clearTimeout(timeoutId);
          console.warn('[TTSPreview] Audio play interrupted, using browser fallback:', playErr);
          void playBrowserFallback().then(finish);
        });
      });
    } catch (err) {
      console.warn('[TTSPreview] Preview error caught, using browser fallback:', err);
      await playBrowserFallback();
    }
  };

  const needsMediaPrompt =
    mediaPerms.queried &&
    !permBannerDismissed &&
    ((mediaPerms.mic !== 'granted' && mediaPerms.mic !== 'unavailable') ||
      (mediaPerms.camera !== 'granted' && mediaPerms.camera !== 'unavailable'));

  const isAnyMediaDenied = mediaPerms.mic === 'denied' || mediaPerms.camera === 'denied';

  const handleRequestAllPermissions = async () => {
    const snap = await requestMediaPermissionsFast({
      audio: true,
      video: true,
      notifications: true,
      isUserGesture: true,
    });
    if (snap.mic === 'denied' || snap.camera === 'denied') {
      setPermGuideOpen(true);
    }
  };

  const permissionBanner = (
    <>
      {needsMediaPrompt && (
        <div
          role="region"
          aria-label="System permissions"
          className={`fixed ${profile ? 'top-16' : 'top-3'} left-1/2 -translate-x-1/2 z-[45] w-[calc(100%-1.5rem)] max-w-md rounded-2xl bg-[#0e1422] border border-sky-500/40 shadow-lg shadow-black/40 px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-white`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="h-8 w-8 rounded-full bg-sky-500/15 border border-sky-400/30 text-sky-400 flex items-center justify-center shrink-0">
              {mediaPerms.mic === 'granted' ? (
                <Camera className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </span>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-white truncate">
                {isAnyMediaDenied
                  ? 'Allow Mic & Camera in Browser / Phone'
                  : 'Allow Microphone & Camera'}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {isAnyMediaDenied
                  ? mediaPerms.isEmbeddedFrame
                    ? 'Open full Chrome tab or enable in Site Settings'
                    : 'Enable in Chrome Settings & Android App Permissions'
                  : 'Tap Allow to enable Voice, Camera & Live Talk'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleRequestAllPermissions()}
              className="px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
            >
              {isAnyMediaDenied ? 'Fix' : 'Allow'}
            </button>
            <button
              type="button"
              onClick={() => setPermBannerDismissed(true)}
              aria-label="Dismiss permission prompt"
              className="h-7 w-7 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {permGuideOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Enable System and Browser Permissions"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[#111622] border border-slate-700/80 shadow-2xl p-5 text-white space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="h-9 w-9 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-400 flex items-center justify-center">
                  <ShieldCheck className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="text-sm font-semibold">System &amp; Browser Permissions</h2>
                  <p className="text-xs text-slate-400">
                    Chrome aur phone ke system permission allow karein
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPermGuideOpen(false)}
                aria-label="Close permission guide"
                className="h-8 w-8 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 px-3 py-2 flex items-center justify-between">
                <span className="text-slate-300">Microphone</span>
                <span
                  className={
                    mediaPerms.mic === 'granted'
                      ? 'text-emerald-400 font-semibold'
                      : mediaPerms.mic === 'denied'
                        ? 'text-red-400 font-semibold'
                        : 'text-amber-300 font-semibold'
                  }
                >
                  {mediaPerms.mic}
                </span>
              </div>
              <div className="rounded-xl bg-slate-900/80 border border-slate-800 px-3 py-2 flex items-center justify-between">
                <span className="text-slate-300">Camera</span>
                <span
                  className={
                    mediaPerms.camera === 'granted'
                      ? 'text-emerald-400 font-semibold'
                      : mediaPerms.camera === 'denied'
                        ? 'text-red-400 font-semibold'
                        : 'text-amber-300 font-semibold'
                  }
                >
                  {mediaPerms.camera}
                </span>
              </div>
            </div>

            <div className="space-y-2.5 text-xs text-slate-300 bg-slate-900/70 border border-slate-800 rounded-xl p-3.5 leading-relaxed">
              <p>
                <strong className="text-white">1. Browser Permission (Chrome):</strong>{' '}
                Address bar ke left side Lock / Tune icon par tap karein →{' '}
                <strong className="text-white">Permissions</strong> →{' '}
                <strong className="text-white">Microphone</strong> aur{' '}
                <strong className="text-white">Camera</strong> ko{' '}
                <strong className="text-emerald-400">Allow</strong> karein aur page reload karein.
              </p>
              <p>
                <strong className="text-white">2. Android System Settings:</strong>{' '}
                Phone ki <strong className="text-white">Settings</strong> →{' '}
                <strong className="text-white">Apps</strong> →{' '}
                <strong className="text-white">Chrome</strong> →{' '}
                <strong className="text-white">Permissions</strong> →{' '}
                <strong className="text-white">Microphone</strong> aur{' '}
                <strong className="text-white">Camera</strong> ko{' '}
                <strong className="text-emerald-400">Allow</strong> par set karein.
              </p>
              {mediaPerms.isEmbeddedFrame && (
                <p className="text-sky-300">
                  <strong className="text-sky-200">3. Direct App Tab (Recommended):</strong>{' '}
                  Preview frame mein Android Chrome kabhi-kabhi permission popup rok deta hai. Neeche
                  &ldquo;Open Full Chrome Tab&rdquo; par tap karne par turant Allow popup aayega.
                </p>
              )}
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <button
                type="button"
                onClick={async () => {
                  const next = await requestMediaPermissionsFast({
                    audio: true,
                    video: true,
                    notifications: true,
                    isUserGesture: true,
                  });
                  if (next.mic === 'granted' && (next.camera === 'granted' || next.camera === 'unavailable')) {
                    setPermGuideOpen(false);
                  }
                }}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
              >
                Request Allow Popup
              </button>
              {mediaPerms.isEmbeddedFrame && typeof window !== 'undefined' && (
                <a
                  href={window.location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Open Full Chrome Tab</span>
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#090C12] text-slate-400">
        {permissionBanner}
        <div className="flex flex-col items-center gap-3">
          <div className="h-9 w-9 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
          <p className="text-sm font-medium tracking-tight">Loading Aura...</p>
        </div>
      </div>
    );
  }

  if (!profile) {
    return (
      <>
        {permissionBanner}
        <Suspense
          fallback={
            <div className="min-h-screen flex items-center justify-center bg-[#090C12] text-slate-400">
              <div className="h-8 w-8 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
            </div>
          }
        >
          <AuthScreen
            onSignInEmail={handleSignInEmail}
            onSignUpEmail={handleSignUpEmail}
            onSignInGoogle={handleSignInGoogle}
            onResetPassword={handleResetPassword}
            onEnterDemo={enterDemoMode}
          />
        </Suspense>
      </>
    );
  }

  const contrastClass = settings.highContrast ? 'contrast-125' : '';

  return (
    <div className={`relative min-h-screen ${contrastClass}`}>
      {activeScreen !== 'video-studio' && permissionBanner}
      {/* Floating active call bar: shown when browsing Settings or Profile while Live Voice or TTS is active */}
      {activeScreen !== 'home' && (liveSessionStatus.isActive || liveSessionStatus.speakingTts) && (
        <FloatingLiveCallBar
          assistantName={settings.assistantName}
          liveState={liveSessionStatus.state}
          speakingTts={liveSessionStatus.speakingTts}
          isMuted={liveSessionStatus.isMuted}
          onToggleMute={() => liveControlsRef.current?.toggleMute()}
          onEndCall={() => {
            void liveControlsRef.current?.stopLive();
            liveControlsRef.current?.stopTts();
          }}
          onReturnHome={() => setActiveScreen('home')}
        />
      )}

      {/* HomeScreen is ALWAYS kept mounted so live WebSocket, Web Audio context, microphone and voice output never disconnect */}
      <div
        className={activeScreen === 'home' ? 'contents' : 'hidden'}
        aria-hidden={activeScreen !== 'home'}
      >
        <HomeScreen
          profile={profile}
          settings={settings}
          effectiveTheme={effectiveTheme}
          messages={messages}
          isScreenActive={activeScreen === 'home'}
          matureUnlockToken={matureUnlockToken}
          isMatureUnlocked={Boolean(matureUnlockToken)}
          onOpenProfile={() => setActiveScreen('profile')}
          onOpenSettings={() => setActiveScreen('settings')}
          onOpenVideoStudio={() => setActiveScreen('video-studio')}
          onOpenPrivacy={() => {
            if (matureUnlockToken) {
              setActiveScreen('privacy');
            } else {
              setPendingMatureModeId('Sexy');
            }
          }}
          onUpdateSettings={handleUpdateSettings}
          onSelectMode={handleSelectPersonaMode}
          onLockMatureModes={handleLockMatureModes}
          onPersistMessage={handlePersistMessage}
          onRecordUploadedFile={handleRecordUploadedFile}
          onGetIdToken={handleGetIdToken}
          onLiveSessionChange={setLiveSessionStatus}
          liveControlsRef={liveControlsRef}
        />
      </div>

      {activeScreen === 'privacy' && (
        <div className="relative z-10 min-h-screen">
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[#090C12] text-slate-400">
                <div className="h-8 w-8 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
              </div>
            }
          >
            <PrivacyScreen
              profile={profile}
              settings={settings}
              effectiveTheme={effectiveTheme}
              messages={privateMessages}
              matureUnlockToken={matureUnlockToken}
              onBackToHome={() => setActiveScreen('home')}
              onOpenSettings={() => setActiveScreen('settings')}
              onUpdateSettings={handleUpdateSettings}
              onSelectMode={handleSelectPersonaMode}
              onLockMatureModes={handleLockMatureModes}
              onPersistMessage={handlePersistPrivateMessage}
              onRecordUploadedFile={handleRecordUploadedFile}
              onGetIdToken={handleGetIdToken}
              onLiveSessionChange={setLiveSessionStatus}
              liveControlsRef={liveControlsRef}
            />
          </Suspense>
        </div>
      )}

      {activeScreen === 'settings' && (
        <div className="relative z-10 min-h-screen">
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[#090C12] text-slate-400">
                <div className="h-8 w-8 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
              </div>
            }
          >
            <SettingsScreen
              profile={profile}
              settings={settings}
              uploadedFiles={uploadedFiles}
              messageCount={messages.length}
              ownerBiometric={ownerBiometric}
              verifiedOwner={verifiedOwner}
              isMatureUnlocked={Boolean(matureUnlockToken)}
              canInstallApp={Boolean(installPrompt)}
              onBack={() => setActiveScreen('home')}
              onInstallApp={handleInstallApp}
              onUpdateSettings={handleUpdateSettings}
              onSelectMode={handleSelectPersonaMode}
              onLockMatureModes={handleLockMatureModes}
              onPreviewVoice={handlePreviewVoice}
              onClearHistory={handleClearHistory}
              onDeleteFile={handleDeleteFile}
              onClearCache={handleClearCache}
              onOpenSecurityProfile={() => setActiveScreen('profile')}
              onSaveOwnerBiometricTemplate={handleSaveOwnerBiometricTemplate}
              onToggleOwnerBiometricEnabled={handleToggleOwnerBiometricEnabled}
              onSaveOwnerBackupPin={handleSaveOwnerBackupPin}
              onDeleteOwnerBiometric={handleDeleteOwnerBiometric}
              onOwnerVerified={handleOwnerVerified}
            />
          </Suspense>
        </div>
      )}

      {activeScreen === 'profile' && (
        <div className="relative z-10 min-h-screen">
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[#090C12] text-slate-400">
                <div className="h-8 w-8 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
              </div>
            }
          >
            <ProfileScreen
              profile={profile}
              messages={messages}
              uploadedFiles={uploadedFiles}
              ownerBiometric={ownerBiometric}
              verifiedOwner={verifiedOwner}
              onBack={() => setActiveScreen('home')}
              onUpdateProfile={handleUpdateProfile}
              onChangePassword={handleChangePassword}
              onLinkGoogle={handleLinkGoogle}
              onClearHistory={handleClearHistory}
              onDeleteFile={handleDeleteFile}
              onClearCache={handleClearCache}
              onLogout={handleLogout}
              onDeleteAccount={handleDeleteAccount}
              onSaveOwnerBiometricTemplate={handleSaveOwnerBiometricTemplate}
              onSaveOwnerBackupPin={handleSaveOwnerBackupPin}
              onOwnerVerified={handleOwnerVerified}
            />
          </Suspense>
        </div>
      )}
      {activeScreen === 'video-studio' && (
        <div className="relative z-10 min-h-screen">
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[#080B12] text-slate-400">
                <div className="h-8 w-8 rounded-full border-2 border-slate-700 border-t-blue-500 animate-spin" />
              </div>
            }
          >
            <VideoStudioScreen onSwitchToAura={() => setActiveScreen('home')} />
          </Suspense>
        </div>
      )}
      {pendingMatureModeId !== null && (
        <Suspense fallback={null}>
          <MatureModePinModal
            open={pendingMatureModeId !== null}
            targetModeId={pendingMatureModeId}
            onUnlockSuccess={(token, modeId) => {
              matureUnlockTokenRef.current = token;
              setMatureUnlockToken(token);
              setPendingMatureModeId(null);
              if (modeId && getAuraMode(modeId).mature) {
                handleUpdateSettings({ assistantMode: modeId });
              }
              setActiveScreen('privacy');
            }}
            onClose={() => setPendingMatureModeId(null)}
          />
        </Suspense>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
