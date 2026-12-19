import React from 'react';
import type {
  AssistantSettings,
  ChatAttachment,
  ChatMessage,
  UserProfile,
} from '../types/assistant';
import { HomeScreen, type LiveSessionStatus, type LiveSessionControls } from './HomeScreen';

interface PrivacyScreenProps {
  profile: UserProfile;
  settings: AssistantSettings;
  effectiveTheme: 'light' | 'dark';
  messages: ChatMessage[];
  matureUnlockToken: string | null;
  onBackToHome: () => void;
  onOpenSettings: () => void;
  onUpdateSettings?: (patch: Partial<AssistantSettings>) => void;
  onSelectMode?: (modeId: string) => void;
  onLockMatureModes?: () => void;
  onPersistMessage: (msg: ChatMessage) => Promise<void>;
  onRecordUploadedFile: (att: ChatAttachment) => Promise<void>;
  onGetIdToken?: () => Promise<string | null>;
  onLiveSessionChange?: (status: LiveSessionStatus) => void;
  liveControlsRef?: React.MutableRefObject<LiveSessionControls | null>;
}

export const PrivacyScreen: React.FC<PrivacyScreenProps> = ({
  profile,
  settings,
  effectiveTheme,
  messages,
  matureUnlockToken,
  onBackToHome,
  onOpenSettings,
  onUpdateSettings,
  onSelectMode,
  onLockMatureModes,
  onPersistMessage,
  onRecordUploadedFile,
  onGetIdToken,
  onLiveSessionChange,
  liveControlsRef,
}) => {
  return (
    <div className="min-h-screen relative bg-[#090C12]">
      <HomeScreen
        profile={profile}
        settings={settings}
        effectiveTheme={effectiveTheme}
        messages={messages}
        isScreenActive={true}
        isPrivacyMode={true}
        matureUnlockToken={matureUnlockToken}
        isMatureUnlocked={true}
        onOpenProfile={() => {}}
        onOpenSettings={onOpenSettings}
        onBackToHome={onBackToHome}
        onUpdateSettings={onUpdateSettings}
        onSelectMode={onSelectMode}
        onLockMatureModes={onLockMatureModes}
        onPersistMessage={onPersistMessage}
        onRecordUploadedFile={onRecordUploadedFile}
        onGetIdToken={onGetIdToken}
        onLiveSessionChange={onLiveSessionChange}
        liveControlsRef={liveControlsRef}
      />
    </div>
  );
};
