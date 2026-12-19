import test from 'node:test';
import assert from 'node:assert/strict';

test('mediaPermissions only queries status when isUserGesture is false and requests audio+video together on user gesture', async () => {
  let getUserMediaCalls: Array<MediaStreamConstraints | undefined> = [];
  const queryCalls: string[] = [];

  const originalNavigator = globalThis.navigator;
  const originalWindow = globalThis.window;

  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      self: {},
      top: {},
    },
  });

  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      mediaDevices: {
        getUserMedia: async (constraints?: MediaStreamConstraints) => {
          getUserMediaCalls.push(constraints);
          return {
            getTracks: () => [{ stop: () => {} }],
          } as unknown as MediaStream;
        },
        getDisplayMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
      },
      permissions: {
        query: async ({ name }: { name: string }) => {
          queryCalls.push(name);
          return {
            state: 'prompt',
            onchange: null,
          };
        },
      },
    },
  });

  try {
    const mod = await import('./mediaPermissions');

    const passive = await mod.requestMediaPermissionsFast({
      audio: true,
      video: true,
      isUserGesture: false,
    });
    assert.equal(getUserMediaCalls.length, 0, 'Must never call getUserMedia without a user gesture');
    assert.equal(passive.mic, 'prompt');
    assert.equal(passive.camera, 'prompt');
    assert.equal(passive.queried, true);
    assert.ok(queryCalls.includes('microphone'));
    assert.ok(queryCalls.includes('camera'));

    const active = await mod.requestMediaPermissionsFast({
      audio: true,
      video: true,
      isUserGesture: true,
    });
    assert.equal(getUserMediaCalls.length, 1);
    assert.deepEqual(getUserMediaCalls[0], { audio: true, video: true });
    assert.equal(active.autoAttempted, true);
  } finally {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: originalNavigator,
    });
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: originalWindow,
    });
  }
});
