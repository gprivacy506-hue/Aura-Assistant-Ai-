import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  KeyRound,
  Lock,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Upload,
  UserCheck,
  X,
} from 'lucide-react';
import type {
  OwnerBiometricRecord,
  OwnerVerificationResult,
} from '../types/assistant';
import {
  decryptFaceDescriptor,
  encryptFaceDescriptor,
  hashOwnerPin,
  verifyOwnerPin,
} from '../utils/biometricCrypto';
import {
  extractFaceBiometricTemplate,
  loadFaceRecognitionModels,
} from '../utils/faceBiometrics';
import {
  evaluateFaceMatch,
  OWNER_DISPLAY_NAME,
  OWNER_FULL_NAME,
} from '../utils/faceMetrics';
import {
  OWNER_REFERENCE_PHOTOS,
  loadOwnerPhotoBlob,
  type OwnerReferencePhoto,
} from '../utils/ownerVisuals';

export type OwnerModalMode = 'enrol' | 'reregister' | 'verify' | 'pin-setup';

interface OwnerRecognitionModalProps {
  open: boolean;
  mode: OwnerModalMode;
  uid: string;
  userEmail: string;
  signInProvider: string;
  isDemo?: boolean;
  biometricRecord: OwnerBiometricRecord | null;
  onClose: () => void;
  onSaveBiometricTemplate: (input: {
    ownerName: string;
    consentTimestamp: string;
    algorithm: string;
    encryptedTemplate: string;
    iv: string;
    salt: string;
  }) => Promise<void>;
  onSaveBackupPin: (pinHash: string, pinSalt: string) => Promise<void>;
  onVerified?: (
    result: Extract<OwnerVerificationResult, { verified: true }>,
  ) => void;
}

type VerifyMethodTab = 'face' | 'pin' | 'account';

export const OwnerRecognitionModal: React.FC<OwnerRecognitionModalProps> = ({
  open,
  mode,
  uid,
  userEmail,
  signInProvider,
  isDemo = false,
  biometricRecord,
  onClose,
  onSaveBiometricTemplate,
  onSaveBackupPin,
  onVerified,
}) => {
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentAcceptedStep, setConsentAcceptedStep] = useState(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [processing, setProcessing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusSuccess, setStatusSuccess] = useState<string | null>(null);
  const [matchConfidenceNote, setMatchConfidenceNote] = useState<string | null>(
    null,
  );

  const [verifyTab, setVerifyTab] = useState<VerifyMethodTab>('face');
  const [pinInput, setPinInput] = useState('');
  const [pinConfirmInput, setPinConfirmInput] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  const biometricRecordRef = useRef(biometricRecord);
  biometricRecordRef.current = biometricRecord;

  // Reset modal transient state ONLY when opened or mode changes, never when biometricRecord saves
  useEffect(() => {
    if (!open) {
      stopCamera();
      return;
    }

    stopCamera();
    setConsentChecked(false);
    setConsentAcceptedStep(false);
    setCameraError(null);
    setProcessing(false);
    setPreviewUrl(null);
    setStatusError(null);
    setStatusSuccess(null);
    setMatchConfidenceNote(null);
    setPinInput('');
    setPinConfirmInput('');

    if (mode !== 'pin-setup') {
      void loadFaceRecognitionModels().catch(() => {});
    }

    const currentRecord = biometricRecordRef.current;
    const hasFaceActive =
      Boolean(currentRecord?.enabled) &&
      Boolean(currentRecord?.encryptedTemplate);
    if (mode === 'verify') {
      if (hasFaceActive) {
        setVerifyTab('face');
      } else if (currentRecord?.pinHash) {
        setVerifyTab('pin');
      } else {
        setVerifyTab('account');
      }
    }
  }, [open, mode, stopCamera]);

  // Ensure camera always stops on unmount
  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  // Attach MediaStream once video element renders
  useEffect(() => {
    if (cameraActive && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      void videoRef.current.play().catch(() => {
        // Auto-play may require muted/playsInline, already set on element
      });
    }
  }, [cameraActive]);

  // Close cleanly on Escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !processing) {
        stopCamera();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, processing, stopCamera, onClose]);

  if (!open) return null;

  const isEnrolment = mode === 'enrol' || mode === 'reregister';
  const hasRegisteredFace = Boolean(biometricRecord?.encryptedTemplate);
  const faceRecognitionEnabled = Boolean(
    biometricRecord?.enabled && hasRegisteredFace,
  );
  const hasBackupPin = Boolean(biometricRecord?.pinHash && biometricRecord?.pinSalt);

  const handleStartCamera = async () => {
    setCameraError(null);
    setStatusError(null);
    setStatusSuccess(null);
    setMatchConfidenceNote(null);

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(
        'Camera capture is unavailable in this browser. Please select a photo from your gallery instead.',
      );
      return;
    }

    try {
      stopCamera();
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch {
      setCameraError(
        'Could not access the device camera. Check camera permissions or select a photo from your gallery.',
      );
    }
  };

  const processBiometricSource = async (
    source: Blob | HTMLCanvasElement,
  ) => {
    setProcessing(true);
    setStatusError(null);
    setStatusSuccess(null);
    setMatchConfidenceNote(null);

    try {
      const extraction = await extractFaceBiometricTemplate(source);
      if (extraction.ok === false) {
        setStatusError(extraction.message);
        return;
      }

      setPreviewUrl(extraction.previewDataUrl);

      if (isEnrolment) {
        const envelope = await encryptFaceDescriptor(uid, extraction.descriptor);
        await onSaveBiometricTemplate({
          ownerName: OWNER_FULL_NAME,
          consentTimestamp: new Date().toISOString(),
          algorithm: envelope.algorithm,
          encryptedTemplate: envelope.encryptedTemplate,
          iv: envelope.iv,
          salt: envelope.salt,
        });
        setStatusSuccess('Owner face registered successfully.');
        setMatchConfidenceNote(
          `Encrypted geometric template (${envelope.algorithm}) associated with ${OWNER_FULL_NAME}'s account.`,
        );
        return;
      }

      // Intentional recognition verification
      if (!biometricRecord || !biometricRecord.enabled || !biometricRecord.encryptedTemplate) {
        setStatusError(
          'Face Recognition is currently disabled or not registered. Use your Backup PIN or Account verification below.',
        );
        return;
      }

      const decrypted = await decryptFaceDescriptor(uid, biometricRecord);
      if (!decrypted) {
        setStatusError(
          'Identity could not be verified. The local biometric decryption key is unavailable on this browser. Please re-register your face or use your Backup PIN.',
        );
        return;
      }

      const evaluation = evaluateFaceMatch(
        extraction.descriptor,
        decrypted,
        extraction.detectionScore,
      );

      if (evaluation.matched) {
        setStatusSuccess(evaluation.message);
        setMatchConfidenceNote(
          `Verified creator & owner (${OWNER_FULL_NAME}) · Similarity ${Math.round(evaluation.similarity * 100)}%`,
        );
        onVerified?.({
          verified: true,
          method: 'face',
          ownerName: OWNER_FULL_NAME,
          greeting: evaluation.message,
          similarity: evaluation.similarity,
          distance: evaluation.distance,
        });
      } else {
        setStatusError(evaluation.message);
        setMatchConfidenceNote(
          'No match claimed. You can retry in clearer lighting or switch to Backup PIN / Account verification.',
        );
      }
    } catch {
      setStatusError(
        isEnrolment
          ? 'Could not encrypt and store your face template. Please try again.'
          : 'Identity could not be verified due to a local verification error.',
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleCaptureCameraFrame = async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) {
      setCameraError('Camera stream is still warming up. Please wait a second and try again.');
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth || 640;
    canvas.height = video.videoHeight || 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setCameraError('Could not capture frame from camera.');
      return;
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    // Immediately turn off camera once frame is captured (no background scanning)
    stopCamera();
    await processBiometricSource(canvas);
  };

  const handleFileSelected = async (files: FileList | null) => {
    const file = files?.[0];
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setStatusError('Please select a valid image file (JPEG, PNG, or WebP).');
      return;
    }
    stopCamera();
    await processBiometricSource(file);
  };

  const handleSelectReferencePhoto = async (photo: OwnerReferencePhoto) => {
    stopCamera();
    setProcessing(true);
    setStatusError(null);
    setStatusSuccess(null);
    setMatchConfidenceNote(null);
    try {
      const blob = await loadOwnerPhotoBlob(photo.path);
      await processBiometricSource(blob);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Could not load the selected reference photo.',
      );
      setProcessing(false);
    }
  };

  const handleSetupPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    setStatusSuccess(null);

    const cleanPin = pinInput.trim();
    if (!/^\d{4,8}$/.test(cleanPin)) {
      setStatusError('Backup PIN must be 4 to 8 digits.');
      return;
    }
    if (cleanPin !== pinConfirmInput.trim()) {
      setStatusError('PIN confirmation does not match.');
      return;
    }

    setProcessing(true);
    try {
      const { pinHash, pinSalt } = await hashOwnerPin(cleanPin, uid);
      await onSaveBackupPin(pinHash, pinSalt);
      setPinInput('');
      setPinConfirmInput('');
      setStatusSuccess('Backup PIN saved securely for non-biometric owner fallback.');
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Unable to save backup PIN.',
      );
    } finally {
      setProcessing(false);
    }
  };

  const handleVerifyPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusError(null);
    setStatusSuccess(null);
    setMatchConfidenceNote(null);

    if (!biometricRecord?.pinHash || !biometricRecord?.pinSalt) {
      setStatusError('No Backup PIN has been configured yet.');
      return;
    }

    setProcessing(true);
    try {
      const ok = await verifyOwnerPin(pinInput, uid, biometricRecord);
      setPinInput('');
      if (ok) {
        const greeting = `Welcome back, ${OWNER_DISPLAY_NAME}.`;
        setStatusSuccess(greeting);
        setMatchConfidenceNote(
          `Verified via Backup PIN (${OWNER_FULL_NAME}).`,
        );
        onVerified?.({
          verified: true,
          method: 'pin',
          ownerName: OWNER_FULL_NAME,
          greeting,
        });
      } else {
        setStatusError(
          'Identity could not be verified. The entered Backup PIN did not match.',
        );
      }
    } finally {
      setProcessing(false);
    }
  };

  const handleVerifyAccountFallback = () => {
    setStatusError(null);
    const greeting = `Welcome back, ${OWNER_DISPLAY_NAME}.`;
    setStatusSuccess(greeting);
    setMatchConfidenceNote(
      isDemo
        ? `Confirmed via active Demo session (${userEmail || 'Local Workspace'}).`
        : `Confirmed via authenticated ${signInProvider} account (${userEmail}).`,
    );
    onVerified?.({
      verified: true,
      method: 'account',
      ownerName: OWNER_FULL_NAME,
      greeting,
    });
  };

  const modalTitle =
    mode === 'enrol'
      ? 'Register Owner Face'
      : mode === 'reregister'
        ? 'Re-register Owner Face'
        : mode === 'pin-setup'
          ? 'Owner Backup PIN'
          : 'Owner Recognition';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="owner-recognition-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
    >
      <div className="w-full max-w-lg max-h-[92vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#131924] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl space-y-5">
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              {mode === 'pin-setup' ? (
                <KeyRound className="h-5 w-5" />
              ) : (
                <ScanFace className="h-5 w-5" />
              )}
            </div>
            <div>
              <h3
                id="owner-recognition-modal-title"
                className="text-lg font-semibold text-slate-900 dark:text-white"
              >
                {modalTitle}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {OWNER_FULL_NAME} · Creator &amp; Owner
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={processing}
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Close Owner Recognition modal"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Status Feedback */}
        {statusError && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 p-3.5 text-xs text-red-700 dark:text-red-300 leading-relaxed"
          >
            <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{statusError}</span>
          </div>
        )}

        {statusSuccess && (
          <div
            role="status"
            className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 p-4 space-y-1"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              <Check className="h-4 w-4 shrink-0" />
              <span>{statusSuccess}</span>
            </div>
            {matchConfidenceNote && (
              <p className="text-xs text-emerald-700/90 dark:text-emerald-400 pl-6">
                {matchConfidenceNote}
              </p>
            )}
          </div>
        )}

        {/* Mode 1: PIN Setup */}
        {mode === 'pin-setup' && (
          <form onSubmit={handleSetupPinSubmit} className="space-y-4">
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Set a 4 to 8 digit Backup PIN so you can still verify owner identity when camera recognition is unavailable, uncertain, or disabled.
            </p>
            <div>
              <label
                htmlFor="owner-pin-new"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                New Backup PIN (4–8 digits)
              </label>
              <input
                id="owner-pin-new"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
                placeholder="Enter 4–8 digits"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm tracking-widest"
              />
            </div>
            <div>
              <label
                htmlFor="owner-pin-confirm"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Confirm Backup PIN
              </label>
              <input
                id="owner-pin-confirm"
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={8}
                value={pinConfirmInput}
                onChange={(e) =>
                  setPinConfirmInput(e.target.value.replace(/\D/g, ''))
                }
                placeholder="Re-enter PIN"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm tracking-widest"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={processing}
                className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {processing ? 'Saving...' : 'Save Backup PIN'}
              </button>
            </div>
          </form>
        )}

        {/* Mode 2: Enrolment / Re-registration Consent Gate */}
        {isEnrolment && !consentAcceptedStep && (
          <div className="space-y-4">
            <div className="rounded-2xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white text-sm">
                <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <span>Biometric Consent &amp; Privacy Notice</span>
              </div>
              <ul className="space-y-1.5 list-disc pl-4">
                <li>
                  Your selected photo or camera frame is processed locally in your browser to generate a mathematical face geometry template.
                </li>
                <li>
                  The template is encrypted with AES-GCM-256 and linked only to your account ({OWNER_FULL_NAME}). Raw photos are never saved as templates.
                </li>
                <li>
                  Face recognition runs only when you intentionally activate it. Normal chat images and background camera scanning are never used for face enrolment or recognition.
                </li>
                <li>
                  No biometric templates are ever sent to AI chat models, and no personal traits (emotion, age, ethnicity, health) are inferred.
                </li>
                <li>
                  You may disable, re-register, or permanently delete your face data at any time.
                </li>
              </ul>
            </div>

            <label className="flex items-start gap-3 p-3.5 rounded-2xl border border-slate-200 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40">
              <input
                type="checkbox"
                checked={consentChecked}
                onChange={(e) => setConsentChecked(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded accent-blue-600 cursor-pointer"
              />
              <span className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">
                I explicitly consent to processing my face geometry template for intentional Owner Recognition and encrypted storage on my account.
              </span>
            </label>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-sm font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!consentChecked}
                onClick={() => setConsentAcceptedStep(true)}
                className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                I Agree &amp; Continue
              </button>
            </div>
          </div>
        )}

        {/* Mode 2b: Enrolment Capture / Upload Step OR Mode 3: Verification */}
        {((isEnrolment && consentAcceptedStep) || mode === 'verify') && (
          <div className="space-y-4">
            {/* Method Switcher Tabs in Verify Mode */}
            {mode === 'verify' && (
              <div
                role="tablist"
                aria-label="Verification method"
                className="grid grid-cols-3 gap-1.5 p-1 rounded-2xl bg-slate-100 dark:bg-slate-800/80"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={verifyTab === 'face'}
                  onClick={() => {
                    setVerifyTab('face');
                    setStatusError(null);
                  }}
                  className={`min-h-[40px] rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    verifyTab === 'face'
                      ? 'bg-white dark:bg-[#1A2230] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <ScanFace className="h-3.5 w-3.5" />
                  <span>Face</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={verifyTab === 'pin'}
                  onClick={() => {
                    stopCamera();
                    setVerifyTab('pin');
                    setStatusError(null);
                  }}
                  className={`min-h-[40px] rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    verifyTab === 'pin'
                      ? 'bg-white dark:bg-[#1A2230] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Backup PIN</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={verifyTab === 'account'}
                  onClick={() => {
                    stopCamera();
                    setVerifyTab('account');
                    setStatusError(null);
                  }}
                  className={`min-h-[40px] rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer ${
                    verifyTab === 'account'
                      ? 'bg-white dark:bg-[#1A2230] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>Account</span>
                </button>
              </div>
            )}

            {/* Face Capture / Upload Panel */}
            {(isEnrolment || verifyTab === 'face') && (
              <div className="space-y-4">
                {mode === 'verify' && !faceRecognitionEnabled ? (
                  <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 p-4 text-xs text-amber-800 dark:text-amber-300 space-y-2 leading-relaxed">
                    <p className="font-semibold">
                      {hasRegisteredFace
                        ? 'Face Recognition is currently disabled.'
                        : 'No owner face template is registered yet.'}
                    </p>
                    <p>
                      Use the Backup PIN or Account tab above for non-biometric verification, or enable/register your face under Settings → Personalisation → Owner Recognition.
                    </p>
                  </div>
                ) : (
                  <>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                      {isEnrolment
                        ? 'Take a clear front-facing photo using your camera or select one of your own photos from your gallery.'
                        : 'Take a camera photo or upload a recent photo to verify against your encrypted owner face template.'}
                    </p>

                    {cameraError && (
                      <div
                        role="alert"
                        className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 p-3 text-xs text-amber-800 dark:text-amber-300"
                      >
                        {cameraError}
                      </div>
                    )}

                    {/* Live Camera Viewport (ONLY active after explicit click) */}
                    {cameraActive && (
                      <div className="space-y-3">
                        <div className="relative overflow-hidden rounded-2xl bg-slate-950 border border-slate-800 aspect-[4/3]">
                          <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            muted
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={stopCamera}
                            className="min-h-[44px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer"
                          >
                            Cancel Camera
                          </button>
                          <button
                            type="button"
                            disabled={processing}
                            onClick={() => void handleCaptureCameraFrame()}
                            className="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
                          >
                            <Camera className="h-4 w-4" />
                            <span>
                              {processing ? 'Processing...' : 'Capture Photo'}
                            </span>
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Preview Thumbnail */}
                    {!cameraActive && previewUrl && (
                      <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-800">
                        <img
                          src={previewUrl}
                          alt="Selected face verification preview"
                          className="h-16 w-16 rounded-xl object-cover shrink-0 border border-slate-200 dark:border-slate-700"
                        />
                        <div className="min-w-0 text-xs text-slate-600 dark:text-slate-400">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {processing
                              ? 'Analyzing face geometry...'
                              : statusSuccess
                                ? 'Processed cleanly'
                                : 'Captured image preview'}
                          </div>
                          <div className="mt-0.5">
                            Processed locally in memory; raw photo is not stored.
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Hidden File Input for Gallery Photo */}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*"
                      aria-label="Select photo from gallery"
                      className="hidden"
                      onChange={(e) => void handleFileSelected(e.target.files)}
                    />

                    {/* Primary Capture / Upload Actions */}
                    {!cameraActive && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <button
                          type="button"
                          disabled={processing}
                          onClick={() => void handleStartCamera()}
                          className="min-h-[46px] px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                        >
                          <Camera className="h-4 w-4" />
                          <span>Take Photo with Camera</span>
                        </button>
                        <button
                          type="button"
                          disabled={processing}
                          onClick={() => fileInputRef.current?.click()}
                          className="min-h-[46px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-slate-100 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
                        >
                          <Upload className="h-4 w-4" />
                          <span>Select Photo from Gallery</span>
                        </button>
                      </div>
                    )}

                    {/* Official Verified Photos of Owner Ansar */}
                    {!cameraActive && (
                      <div className="pt-2 space-y-2 border-t border-slate-100 dark:border-slate-800/80">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            अंसार की आधिकारिक तस्वीरें (Owner Reference Photos)
                          </span>
                          <span className="text-[11px] text-slate-500">1-Tap to {isEnrolment ? 'Register' : 'Verify'}</span>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                          {OWNER_REFERENCE_PHOTOS.map((photo) => (
                            <button
                              key={photo.id}
                              type="button"
                              disabled={processing}
                              onClick={() => void handleSelectReferencePhoto(photo)}
                              className="group relative overflow-hidden rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-[#1A2230] p-1.5 text-left hover:border-blue-500 dark:hover:border-blue-400 hover:shadow-md transition-all cursor-pointer disabled:opacity-60"
                            >
                              <div className="relative aspect-[4/5] w-full overflow-hidden rounded-lg bg-slate-200 dark:bg-slate-800">
                                <img
                                  src={photo.path}
                                  alt={photo.title}
                                  loading="lazy"
                                  className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-200"
                                />
                                {photo.recommendedForBiometrics && (
                                  <span className="absolute bottom-1 left-1 right-1 bg-black/60 backdrop-blur-xs text-[9px] text-emerald-300 font-medium px-1 py-0.5 rounded text-center truncate">
                                    Frontal Face
                                  </span>
                                )}
                              </div>
                              <div className="mt-1.5 px-0.5">
                                <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100 line-clamp-1 leading-tight">
                                  {photo.title.replace(' Portrait', '')}
                                </div>
                                <div className="text-[10px] text-slate-500 line-clamp-1 mt-0.5">
                                  {photo.hindiTitle.split(' ')[0]} {photo.hindiTitle.split(' ')[1]}
                                </div>
                              </div>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {processing && (
                      <div className="flex items-center justify-center gap-2 py-2 text-xs text-blue-600 dark:text-blue-400 font-medium">
                        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                        <span>
                          {isEnrolment
                            ? 'Detecting face and encrypting biometric template...'
                            : 'Detecting face and comparing encrypted template...'}
                        </span>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Non-Biometric Fallback 1: Backup PIN */}
            {mode === 'verify' && verifyTab === 'pin' && (
              <form onSubmit={handleVerifyPinSubmit} className="space-y-4">
                {!hasBackupPin ? (
                  <div className="rounded-2xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-400">
                    No Backup PIN has been configured yet. You can set a Backup PIN under Settings → Personalisation → Owner Recognition, or use the Account tab.
                  </div>
                ) : (
                  <>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Enter your 4–8 digit owner Backup PIN to verify without using the camera.
                    </p>
                    <div>
                      <label
                        htmlFor="verify-owner-pin"
                        className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
                      >
                        Backup PIN
                      </label>
                      <input
                        id="verify-owner-pin"
                        type="password"
                        inputMode="numeric"
                        autoComplete="off"
                        maxLength={8}
                        value={pinInput}
                        onChange={(e) =>
                          setPinInput(e.target.value.replace(/\D/g, ''))
                        }
                        placeholder="Enter Backup PIN"
                        className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-700 text-sm tracking-widest"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={processing || pinInput.length < 4}
                      className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {processing ? 'Verifying...' : 'Verify Backup PIN'}
                    </button>
                  </>
                )}
              </form>
            )}

            {/* Non-Biometric Fallback 2: Account Authentication */}
            {mode === 'verify' && verifyTab === 'account' && (
              <div className="space-y-4">
                <div className="rounded-2xl bg-slate-50 dark:bg-[#1A2230] border border-slate-200 dark:border-slate-800 p-4 space-y-2 text-xs text-slate-700 dark:text-slate-300">
                  <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                    <Lock className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                    <span>Signed-In Account Verification</span>
                  </div>
                  <p>
                    Active account: <span className="font-mono">{userEmail || 'Local Workspace'}</span> ({isDemo ? 'Demo Workspace' : signInProvider})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleVerifyAccountFallback}
                  className="w-full min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
                >
                  Confirm Identity with Active Account
                </button>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                disabled={processing}
                onClick={() => {
                  stopCamera();
                  onClose();
                }}
                className="min-h-[42px] px-4 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
              >
                {statusSuccess ? 'Done' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
