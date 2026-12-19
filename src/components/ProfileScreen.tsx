import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Download,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Link2,
  LogOut,
  ShieldCheck,
  Trash2,
  HardDrive,
  User as UserIcon,
  AlertCircle,
  ScanFace,
} from 'lucide-react';
import type {
  ChatMessage,
  OwnerBiometricRecord,
  OwnerVerificationResult,
  UploadedFileRecord,
  UserProfile,
} from '../types/assistant';
import {
  extractInitials,
  formatFileSize,
  validatePasswordChange,
} from '../utils/assistantLogic';
import { OWNER_FULL_NAME } from '../utils/faceMetrics';
import { ConfirmDialog } from './ConfirmDialog';
import { OwnerRecognitionModal } from './OwnerRecognitionModal';

interface ProfileScreenProps {
  profile: UserProfile;
  messages: ChatMessage[];
  uploadedFiles: UploadedFileRecord[];
  ownerBiometric: OwnerBiometricRecord | null;
  verifiedOwner: {
    ownerName: string;
    method: 'face' | 'pin' | 'account';
    verifiedAt: string;
  } | null;
  onBack: () => void;
  onUpdateProfile: (updates: { displayName: string; photoURL?: string }) => Promise<void>;
  onChangePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  onLinkGoogle: () => Promise<void>;
  onClearHistory: () => Promise<void>;
  onDeleteFile: (fileId: string) => Promise<void>;
  onClearCache: () => void;
  onLogout: () => Promise<void>;
  onDeleteAccount: () => Promise<void>;
  onSaveOwnerBiometricTemplate: (input: {
    ownerName: string;
    consentTimestamp: string;
    algorithm: string;
    encryptedTemplate: string;
    iv: string;
    salt: string;
  }) => Promise<void>;
  onSaveOwnerBackupPin: (pinHash: string, pinSalt: string) => Promise<void>;
  onOwnerVerified: (
    result: Extract<OwnerVerificationResult, { verified: true }>,
  ) => void;
}

export const ProfileScreen: React.FC<ProfileScreenProps> = ({
  profile,
  messages,
  uploadedFiles,
  ownerBiometric,
  verifiedOwner,
  onBack,
  onUpdateProfile,
  onChangePassword,
  onLinkGoogle,
  onClearHistory,
  onDeleteFile,
  onClearCache,
  onLogout,
  onDeleteAccount,
  onSaveOwnerBiometricTemplate,
  onSaveOwnerBackupPin,
  onOwnerVerified,
}) => {
  const [editingProfile, setEditingProfile] = useState(false);
  const [nameDraft, setNameDraft] = useState(profile.displayName);
  const [photoDraft, setPhotoDraft] = useState(profile.photoURL);
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyQuery, setHistoryQuery] = useState('');

  const [confirmClearHistory, setConfirmClearHistory] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [ownerVerifyOpen, setOwnerVerifyOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  const avatarInputRef = useRef<HTMLInputElement | null>(null);

  const totalStorageBytes = uploadedFiles.reduce((sum, f) => sum + f.size, 0);
  const isGoogleConnected =
    profile.signInProvider.includes('google') || profile.signInProvider === 'google.com';
  const requiresCurrentPw = !isGoogleConnected && !profile.isDemo;

  const handleAvatarSelected = (files: FileList | null) => {
    const file = files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string' && reader.result.length < 480) {
        setPhotoDraft(reader.result);
      } else {
        setProfileNotice(
          'Local image preview applied. For synced cloud avatars, paste an image URL or choose a compact icon.',
        );
        if (typeof reader.result === 'string') {
          setPhotoDraft(reader.result.slice(0, 480));
        }
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError(null);
    setProfileNotice(null);
    if (!nameDraft.trim()) {
      setActionError('Display name cannot be empty.');
      return;
    }
    setProfileSaving(true);
    try {
      await onUpdateProfile({
        displayName: nameDraft.trim(),
        photoURL: photoDraft.trim(),
      });
      setEditingProfile(false);
      setProfileNotice('Profile updated.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);
    const errs = validatePasswordChange({
      currentPassword,
      newPassword,
      confirmPassword,
      requiresCurrentPassword: requiresCurrentPw,
    });
    const firstErr = Object.values(errs)[0];
    if (firstErr) {
      setPwError(firstErr);
      return;
    }
    setPwSaving(true);
    try {
      await onChangePassword(currentPassword, newPassword);
      setPwSuccess('Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setShowPasswordForm(false);
    } catch (err) {
      setPwError(err instanceof Error ? err.message : 'Unable to update password.');
    } finally {
      setPwSaving(false);
    }
  };

  const handleExportData = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      profile: {
        displayName: profile.displayName,
        email: profile.email,
        signInProvider: profile.signInProvider,
      },
      messages,
      uploadedFiles,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aura-assistant-data-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmDeleteAccount = async () => {
    setDeletingAccount(true);
    setActionError(null);
    try {
      await onDeleteAccount();
      setConfirmDeleteAccount(false);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'Could not delete account. Please sign in again and retry.',
      );
      setConfirmDeleteAccount(false);
    } finally {
      setDeletingAccount(false);
    }
  };

  const filteredHistory = messages.filter((m) =>
    m.content.toLowerCase().includes(historyQuery.trim().toLowerCase()),
  );

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] dark:bg-[#0B0F17] text-slate-900 dark:text-slate-100">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 h-14 px-4 flex items-center justify-between bg-[#F7F8FA] dark:bg-[#0B0F17] border-b border-slate-200/80 dark:border-slate-800/80">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Assistant Home"
          className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-200/60 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <h1 className="text-base font-semibold tracking-tight">Account & Profile</h1>
        <div className="w-10" aria-hidden="true" />
      </header>

      <main className="flex-1 w-full max-w-3xl mx-auto px-4 py-6 space-y-6 pb-16">
        {actionError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 p-4 text-sm text-red-700 dark:text-red-300"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{actionError}</span>
          </div>
        )}

        {profileNotice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 p-3.5 text-sm text-emerald-800 dark:text-emerald-300"
          >
            <Check className="h-4 w-4 shrink-0" />
            <span>{profileNotice}</span>
          </div>
        )}

        {/* Profile Header Card */}
        <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 p-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-5">
            <div className="relative shrink-0 self-start">
              {profile.photoURL ? (
                <img
                  src={profile.photoURL}
                  alt={profile.displayName}
                  referrerPolicy="no-referrer"
                  className="h-20 w-20 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
              ) : (
                <div className="h-20 w-20 rounded-full bg-gradient-to-br from-blue-600 to-sky-500 text-white text-xl font-semibold flex items-center justify-center">
                  {extractInitials(profile.displayName, profile.email)}
                </div>
              )}
              {editingProfile && (
                <>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => handleAvatarSelected(e.target.files)}
                  />
                  <button
                    type="button"
                    onClick={() => avatarInputRef.current?.click()}
                    aria-label="Upload profile picture"
                    className="absolute -bottom-1 -right-1 h-9 w-9 rounded-full bg-slate-900 dark:bg-white text-white dark:text-slate-900 flex items-center justify-center shadow-md cursor-pointer"
                  >
                    <Camera className="h-4 w-4" />
                  </button>
                </>
              )}
            </div>

            <div className="flex-1 min-w-0">
              <h2 className="text-xl font-semibold text-slate-900 dark:text-white truncate">
                {profile.displayName}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 truncate mt-0.5">
                {profile.email}
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  {profile.isDemo
                    ? 'Demo Session'
                    : isGoogleConnected
                      ? 'Google Account'
                      : 'Email & Password'}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {profile.emailVerified ? 'Verified' : 'Standard Access'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">
                  Member since {new Date(profile.createdAt).toLocaleDateString()}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                setNameDraft(profile.displayName);
                setPhotoDraft(profile.photoURL);
                setEditingProfile((prev) => !prev);
              }}
              className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors cursor-pointer self-start sm:self-center whitespace-nowrap"
            >
              {editingProfile ? 'Cancel Edit' : 'Edit Profile'}
            </button>
          </div>

          {editingProfile && (
            <form
              onSubmit={handleSaveProfile}
              className="mt-6 pt-6 border-t border-slate-100 dark:border-slate-800 space-y-4"
            >
              <div>
                <label
                  htmlFor="profile-display-name"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Display Name
                </label>
                <input
                  id="profile-display-name"
                  type="text"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div>
                <label
                  htmlFor="profile-photo-url"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                >
                  Profile Picture URL (optional)
                </label>
                <input
                  id="profile-photo-url"
                  type="url"
                  value={photoDraft}
                  onChange={(e) => setPhotoDraft(e.target.value)}
                  placeholder="https://example.com/avatar.jpg"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60"
                >
                  {profileSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Account Information & Connected Sign-In Methods */}
        <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 divide-y divide-slate-100 dark:divide-slate-800/80">
          <div className="p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                <UserIcon className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium">Account Information</div>
                <div className="text-xs text-slate-500 dark:text-slate-400 font-mono truncate">
                  ID: {profile.uid}
                </div>
              </div>
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Active
            </span>
          </div>

          <div className="p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Link2 className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium">Connected Sign-In Methods</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {isGoogleConnected ? 'Google Account linked' : 'Email & Password'}
                </div>
              </div>
            </div>
            {!isGoogleConnected && !profile.isDemo && (
              <button
                type="button"
                onClick={onLinkGoogle}
                className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                Link Google
              </button>
            )}
          </div>

          {/* Intentional Owner Recognition */}
          <div className="p-5 flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="h-10 w-10 rounded-xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <ScanFace className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium">Owner Recognition</div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {verifiedOwner
                    ? `Verified: ${verifiedOwner.ownerName} (${verifiedOwner.method})`
                    : ownerBiometric?.encryptedTemplate && ownerBiometric.enabled
                      ? `${OWNER_FULL_NAME} · Face template registered`
                      : ownerBiometric?.encryptedTemplate && !ownerBiometric.enabled
                        ? 'Face Recognition disabled · PIN/Account fallback ready'
                        : 'Optional face, PIN, or account owner verification'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOwnerVerifyOpen(true)}
              className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              Verify Owner
            </button>
          </div>

          {/* Change Password */}
          <div className="p-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">Password & Security</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400">
                    Update your account password
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowPasswordForm((prev) => !prev);
                  setPwError(null);
                  setPwSuccess(null);
                }}
                className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                {showPasswordForm ? 'Close' : 'Change Password'}
              </button>
            </div>

            {pwSuccess && (
              <p className="mt-3 text-xs text-emerald-600 dark:text-emerald-400">
                {pwSuccess}
              </p>
            )}

            {showPasswordForm && (
              <form onSubmit={handlePasswordSubmit} className="mt-4 space-y-3 pt-4 border-t border-slate-100 dark:border-slate-800">
                {pwError && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                    {pwError}
                  </p>
                )}

                {requiresCurrentPw && (
                  <div>
                    <label
                      htmlFor="pw-current"
                      className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Current Password
                    </label>
                    <div className="relative">
                      <input
                        id="pw-current"
                        type={showCurrentPw ? 'text' : 'password'}
                        value={currentPassword}
                        onChange={(e) => setCurrentPassword(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCurrentPw((v) => !v)}
                        aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 cursor-pointer"
                      >
                        {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="pw-new"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      id="pw-new"
                      type={showNewPw ? 'text' : 'password'}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw((v) => !v)}
                      aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 cursor-pointer"
                    >
                      {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="pw-confirm"
                    className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
                  >
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <input
                      id="pw-confirm"
                      type={showConfirmPw ? 'text' : 'password'}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      className="w-full min-h-[44px] pl-3.5 pr-11 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPw((v) => !v)}
                      aria-label={showConfirmPw ? 'Hide confirm password' : 'Show confirm password'}
                      className="absolute right-1 top-1/2 -translate-y-1/2 min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 cursor-pointer"
                    >
                      {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={pwSaving}
                    className="min-h-[44px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium cursor-pointer disabled:opacity-60"
                  >
                    {pwSaving ? 'Updating...' : 'Update Password'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>

        {/* Chat History & Data / Storage */}
        <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 divide-y divide-slate-100 dark:divide-slate-800/80">
          <div className="p-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <History className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">Chat History</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {messages.length} saved {messages.length === 1 ? 'message' : 'messages'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setHistoryOpen((prev) => !prev)}
                  className="min-h-[40px] px-3.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium cursor-pointer"
                >
                  {historyOpen ? 'Hide' : 'View'}
                </button>
                {messages.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearHistory(true)}
                    className="min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {historyOpen && (
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                <input
                  type="search"
                  value={historyQuery}
                  onChange={(e) => setHistoryQuery(e.target.value)}
                  placeholder="Search conversation history..."
                  aria-label="Search conversation history"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm"
                />
                {filteredHistory.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 py-3 text-center">
                    No matching messages found.
                  </p>
                ) : (
                  <div className="max-h-60 overflow-y-auto space-y-2 pr-1">
                    {filteredHistory.slice(-30).map((m) => (
                      <div
                        key={m.id}
                        className="p-3 rounded-xl bg-slate-50 dark:bg-[#1A2230] text-xs"
                      >
                        <div className="flex items-center justify-between text-slate-500 dark:text-slate-400 mb-1">
                          <span className="font-medium">
                            {m.role === 'user' ? 'You' : 'Assistant'} · {m.mode}
                          </span>
                          <span className="font-mono">
                            {new Date(m.createdAt).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                        <p className="text-slate-800 dark:text-slate-200 line-clamp-2">
                          {m.content}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 flex items-center justify-center shrink-0">
                  <HardDrive className="h-5 w-5" />
                </div>
                <div>
                  <div className="text-sm font-medium">Data & Storage</div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 font-mono">
                    {uploadedFiles.length} files · {formatFileSize(totalStorageBytes)}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleExportData}
                  className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClearCache();
                    setCacheNotice('Temporary cache cleared.');
                    setTimeout(() => setCacheNotice(null), 2500);
                  }}
                  className="min-h-[40px] px-3 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium cursor-pointer"
                >
                  Clear Cache
                </button>
              </div>
            </div>

            {cacheNotice && (
              <p className="mt-2.5 text-xs text-emerald-600 dark:text-emerald-400">
                {cacheNotice}
              </p>
            )}

            {uploadedFiles.length > 0 && (
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
                {uploadedFiles.slice(0, 6).map((file) => (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-3 py-1.5 text-xs"
                  >
                    <span className="truncate text-slate-700 dark:text-slate-300">
                      {file.name}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-slate-500">
                        {formatFileSize(file.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteFile(file.id)}
                        aria-label={`Delete ${file.name}`}
                        className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Session Actions: Log Out & Delete Account */}
        <section className="rounded-3xl bg-white dark:bg-[#131924] border border-slate-200/80 dark:border-slate-800/80 divide-y divide-slate-100 dark:divide-slate-800/80 overflow-hidden">
          <button
            type="button"
            onClick={onLogout}
            className="w-full min-h-[56px] px-5 flex items-center justify-between text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-3 text-sm font-medium text-slate-900 dark:text-white">
              <LogOut className="h-4 w-4 text-slate-500" />
              Log Out
            </span>
            <ShieldCheck className="h-4 w-4 text-slate-400" />
          </button>

          <button
            type="button"
            onClick={() => setConfirmDeleteAccount(true)}
            className="w-full min-h-[56px] px-5 flex items-center justify-between text-left hover:bg-red-50/70 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
          >
            <span className="flex items-center gap-3 text-sm font-medium text-red-600 dark:text-red-400">
              <Trash2 className="h-4 w-4" />
              Delete Account
            </span>
          </button>
        </section>
      </main>

      <ConfirmDialog
        open={confirmClearHistory}
        title="Clear chat history?"
        description="All saved messages in your conversation history will be permanently removed."
        confirmLabel="Clear History"
        destructive
        onConfirm={async () => {
          await onClearHistory();
          setConfirmClearHistory(false);
        }}
        onCancel={() => setConfirmClearHistory(false)}
      />

      <ConfirmDialog
        open={confirmDeleteAccount}
        title="Delete your account?"
        description="This permanently deletes your profile, preferences, chat history, uploaded file records, and any encrypted biometric face data. This action cannot be undone."
        confirmLabel="Delete Account"
        destructive
        busy={deletingAccount}
        onConfirm={handleConfirmDeleteAccount}
        onCancel={() => setConfirmDeleteAccount(false)}
      />

      <OwnerRecognitionModal
        open={ownerVerifyOpen}
        mode="verify"
        uid={profile.uid}
        userEmail={profile.email}
        signInProvider={profile.signInProvider}
        isDemo={profile.isDemo}
        biometricRecord={ownerBiometric}
        onClose={() => setOwnerVerifyOpen(false)}
        onSaveBiometricTemplate={onSaveOwnerBiometricTemplate}
        onSaveBackupPin={onSaveOwnerBackupPin}
        onVerified={onOwnerVerified}
      />
    </div>
  );
};
