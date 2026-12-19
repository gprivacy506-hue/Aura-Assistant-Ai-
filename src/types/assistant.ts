export type ThemeMode = 'light' | 'dark' | 'system';
export type ResponseStyle = 'balanced' | 'concise' | 'detailed' | 'creative';
export type VoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';
export type InteractionMode = 'text' | 'voice' | 'live';
export type OrbState = 'idle' | 'listening' | 'user-speaking' | 'thinking' | 'ai-speaking';
export type ActiveScreen = 'home' | 'profile' | 'settings' | 'privacy' | 'video-studio';
export type LiveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'listening'
  | 'ai-speaking'
  | 'reconnecting'
  | 'error';
export type ChatResponseStatus =
  | 'idle'
  | 'sending'
  | 'thinking'
  | 'generating'
  | 'completed'
  | 'error';
export type MicSttStatus =
  | 'default'
  | 'listening'
  | 'processing'
  | 'transcribing'
  | 'ready'
  | 'error';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  signInProvider: string;
  emailVerified: boolean;
  isDemo?: boolean;
  role?: 'owner' | 'user';
  isVerifiedOwner?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SafeUserContext {
  uid?: string;
  displayName?: string;
  email?: string;
  isVerifiedOwner: boolean;
  preferredAddress?: string;
  isLiveVoice?: boolean;
  recentMessages?: Array<{ role: string; content: string }>;
}

export interface AssistantSettings {
  assistantName: string;
  assistantMode: string;
  customModePrompt: string;
  responseStyle: ResponseStyle;
  voiceName: VoiceName;
  speechSpeed: number;
  preferredLanguage: string;
  personalization: string;
  voiceOutputEnabled: boolean;
  autoPlayVoice: boolean;
  noiseSuppression: boolean;
  autoSendVoice: boolean;
  liveCaptions: boolean;
  liveInterruptionSensitivity: 'low' | 'balanced' | 'high';
  backgroundVoiceEnabled: boolean;
  theme: ThemeMode;
  compactDensity: boolean;
  orbIntensity: 'standard' | 'subtle';
  notificationsEnabled: boolean;
  responseAlerts: boolean;
  voiceReminders: boolean;
  quietHours: boolean;
  saveChatHistory: boolean;
  personalizationMemory: boolean;
  appLockEnabled: boolean;
  sessionTimeoutMinutes: number;
  uiLanguage: string;
  highContrast: boolean;
  reducedMotion: boolean;
  largeTouchControls: boolean;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: 'image' | 'document';
  base64Data: string;
  previewUrl?: string;
  textPreview?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  mode: InteractionMode;
  attachments?: ChatAttachment[];
  attachmentNames?: string[];
  createdAt: string;
  isError?: boolean;
}

export interface UploadedFileRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

export interface OwnerBiometricRecord {
  id: string;
  userId: string;
  ownerName: string;
  enabled: boolean;
  consentAccepted: boolean;
  consentTimestamp: string;
  algorithm: string;
  templateVersion: number;
  encryptedTemplate?: string;
  iv?: string;
  salt?: string;
  pinHash?: string;
  pinSalt?: string;
  createdAt: string;
  updatedAt: string;
}

export type OwnerVerificationResult =
  | {
      verified: true;
      method: 'face' | 'pin' | 'account';
      ownerName: string;
      greeting: string;
      similarity?: number;
      distance?: number;
    }
  | {
      verified: false;
      reason:
        | 'disabled'
        | 'not_registered'
        | 'no_face'
        | 'multiple_faces'
        | 'low_quality'
        | 'mismatch'
        | 'key_unavailable'
        | 'error';
      message: string;
    };
