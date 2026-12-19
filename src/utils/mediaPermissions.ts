export type MediaPermissionState = 'prompt' | 'granted' | 'denied' | 'unavailable' | 'checking';

export interface MediaPermissionsSnapshot {
  mic: MediaPermissionState;
  camera: MediaPermissionState;
  notifications: MediaPermissionState;
  screenShareSupported: boolean;
  isEmbeddedFrame: boolean;
  queried: boolean;
  autoAttempted: boolean;
}

type Listener = (snapshot: MediaPermissionsSnapshot) => void;

const listeners = new Set<Listener>();

function detectEmbeddedFrame(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function detectScreenShareSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices) &&
    typeof navigator.mediaDevices.getDisplayMedia === 'function'
  );
}

function detectInitialNotificationState(): MediaPermissionState {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unavailable';
  }
  const perm = Notification.permission;
  if (perm === 'granted') return 'granted';
  if (perm === 'denied') return 'denied';
  return 'prompt';
}

let currentSnapshot: MediaPermissionsSnapshot = {
  mic: 'checking',
  camera: 'checking',
  notifications: detectInitialNotificationState(),
  screenShareSupported: detectScreenShareSupported(),
  isEmbeddedFrame: detectEmbeddedFrame(),
  queried: false,
  autoAttempted: false,
};

let inFlightRequest: Promise<MediaPermissionsSnapshot> | null = null;
let initializedWatchers = false;

function emit(next: Partial<MediaPermissionsSnapshot>) {
  currentSnapshot = {
    ...currentSnapshot,
    screenShareSupported: detectScreenShareSupported(),
    isEmbeddedFrame: detectEmbeddedFrame(),
    ...next,
  };
  for (const listener of listeners) {
    listener(currentSnapshot);
  }
}

export function getMediaPermissionsSnapshot(): MediaPermissionsSnapshot {
  return currentSnapshot;
}

export function subscribeMediaPermissions(listener: Listener): () => void {
  listeners.add(listener);
  listener(currentSnapshot);
  return () => {
    listeners.delete(listener);
  };
}

function stopStream(stream: MediaStream | null | undefined) {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore track cleanup errors
    }
  }
}

function classifyMediaError(err: unknown): MediaPermissionState {
  const name = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err ?? '');
  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    name === 'OverconstrainedError' ||
    /requested device not found|no.*device/i.test(msg)
  ) {
    return 'unavailable';
  }
  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    /permission denied|not allowed/i.test(msg)
  ) {
    return 'denied';
  }
  return 'prompt';
}

export async function queryMediaPermissions(): Promise<MediaPermissionsSnapshot> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    emit({
      mic: 'unavailable',
      camera: 'unavailable',
      notifications: detectInitialNotificationState(),
      queried: true,
    });
    return currentSnapshot;
  }

  let mic: MediaPermissionState = currentSnapshot.mic === 'checking' ? 'prompt' : currentSnapshot.mic;
  let camera: MediaPermissionState =
    currentSnapshot.camera === 'checking' ? 'prompt' : currentSnapshot.camera;

  if (navigator.permissions?.query) {
    const [micRes, camRes] = await Promise.allSettled([
      navigator.permissions.query({ name: 'microphone' as PermissionName }),
      navigator.permissions.query({ name: 'camera' as PermissionName }),
    ]);

    if (micRes.status === 'fulfilled') {
      mic = micRes.value.state as MediaPermissionState;
      if (!initializedWatchers) {
        micRes.value.onchange = () => {
          emit({ mic: micRes.value.state as MediaPermissionState });
        };
      }
    }
    if (camRes.status === 'fulfilled') {
      camera = camRes.value.state as MediaPermissionState;
      if (!initializedWatchers) {
        camRes.value.onchange = () => {
          emit({ camera: camRes.value.state as MediaPermissionState });
        };
      }
    }
    initializedWatchers = true;
  }

  emit({
    mic,
    camera,
    notifications: detectInitialNotificationState(),
    queried: true,
  });
  return currentSnapshot;
}

/**
 * Requests Microphone and Camera (plus optional Notifications) ONLY during an explicit user gesture
 * so Chrome/Android displays the native Allow popup instead of blocking unprompted requests.
 */
export async function requestMediaPermissionsFast(options?: {
  audio?: boolean;
  video?: boolean;
  notifications?: boolean;
  isUserGesture?: boolean;
}): Promise<MediaPermissionsSnapshot> {
  if (inFlightRequest) {
    return inFlightRequest;
  }

  const wantAudio = options?.audio !== false;
  const wantVideo = options?.video === true;
  const wantNotifications = options?.notifications === true;
  const isGesture = options?.isUserGesture === true;

  const task = (async (): Promise<MediaPermissionsSnapshot> => {
    if (!isGesture) {
      return queryMediaPermissions();
    }

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      emit({
        mic: 'unavailable',
        camera: 'unavailable',
        notifications: detectInitialNotificationState(),
        queried: true,
        autoAttempted: true,
      });
      return currentSnapshot;
    }

    const requestIndividual = async (kind: 'audio' | 'video') => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(
          kind === 'audio' ? { audio: true } : { video: true },
        );
        stopStream(stream);
        emit(kind === 'audio' ? { mic: 'granted' } : { camera: 'granted' });
      } catch (err) {
        const state = classifyMediaError(err);
        emit(kind === 'audio' ? { mic: state } : { camera: state });
      }
    };

    if (wantAudio && wantVideo) {
      try {
        // Combined call prompts for both Microphone and Camera cleanly in one native Chrome/Android dialog
        const combinedStream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: true,
        });
        stopStream(combinedStream);
        emit({ mic: 'granted', camera: 'granted' });
      } catch (combinedErr) {
        const combinedName =
          combinedErr instanceof DOMException ? combinedErr.name : '';
        // If device lacks camera or one device failed constraint, probe individually so available hardware grants
        if (
          combinedName === 'NotFoundError' ||
          combinedName === 'DevicesNotFoundError' ||
          combinedName === 'OverconstrainedError' ||
          combinedName === 'NotReadableError' ||
          combinedName === 'AbortError'
        ) {
          await requestIndividual('audio');
          await requestIndividual('video');
        } else {
          const state = classifyMediaError(combinedErr);
          emit({ mic: state, camera: state });
        }
      }
    } else if (wantAudio) {
      await requestIndividual('audio');
    } else if (wantVideo) {
      await requestIndividual('video');
    }

    if (wantNotifications && typeof window !== 'undefined' && 'Notification' in window) {
      try {
        if (Notification.permission === 'default') {
          const result = await Notification.requestPermission();
          emit({
            notifications:
              result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'prompt',
          });
        } else {
          emit({ notifications: detectInitialNotificationState() });
        }
      } catch {
        // Ignore notification permission errors on unsupported mobile browsers
      }
    }

    await queryMediaPermissions();
    emit({ autoAttempted: true });
    return currentSnapshot;
  })();

  inFlightRequest = task;
  try {
    return await task;
  } finally {
    inFlightRequest = null;
  }
}
