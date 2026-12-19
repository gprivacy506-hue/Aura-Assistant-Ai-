import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendTranscriptSegment,
  buildLiveGreetingPrompt,
  buildSystemInstruction,
  buildTtsVoiceStyle,
  classifyAttachment,
  DEFAULT_SETTINGS,
  extractInitials,
  formatDuration,
  formatFileSize,
  mergeDictationIntoInput,
  normalizeSettings,
  resolveEffectiveTheme,
  resolveLiveMessageDispatchTarget,
  shouldIncludeVisualCatalog,
  validatePasswordChange,
  validateSignInForm,
  validateSignUpForm,
} from './assistantLogic';
import {
  downsampleTo16kHz,
  isCloudTtsInCooldown,
  setCloudTtsCooldownSeconds,
  stripMarkdownForSpeech,
} from './audioClient';
import {
  blendRgb,
  blendScalar,
  INITIAL_ORB_WEIGHTS,
  stepAudioEnvelope,
  stepStateWeights,
} from './orbMath';
import {
  cosineSimilarity,
  euclideanDistance,
  evaluateFaceMatch,
} from './faceMetrics';
import {
  clearLocalBiometricKey,
  decryptFaceDescriptor,
  encryptFaceDescriptor,
  hashOwnerPin,
  verifyOwnerPin,
} from './biometricCrypto';
import { evaluateVerifiedOwnerRole } from './ownerAuth';

test('stripMarkdownForSpeech removes code blocks, formatting symbols, and links cleanly', () => {
  const input = 'Hello **Aura**! See [docs](https://example.com) and:\n```ts\nconst x = 1;\n```\nDone.';
  assert.equal(stripMarkdownForSpeech(input), 'Hello Aura ! See docs and: Done.');
});

test('cloud TTS cooldown respects minimum and maximum bounds cleanly', () => {
  const base = 1_700_000_000_000;
  setCloudTtsCooldownSeconds(15, base);
  assert.equal(isCloudTtsInCooldown(base + 5000), true);
  assert.equal(isCloudTtsInCooldown(base + 16000), false);
});

test('downsampleTo16kHz reduces 48kHz audio to 16kHz cleanly', () => {
  const input48k = new Float32Array(4800).fill(0.5);
  const out16k = downsampleTo16kHz(input48k, 48000);
  assert.equal(out16k.length, 1600);
  assert.ok(Math.abs(out16k[0] - 0.5) < 0.001);

  const passthrough = downsampleTo16kHz(new Float32Array(100), 16000);
  assert.equal(passthrough.length, 100);
});

test('validateSignInForm catches empty and invalid inputs', () => {
  const empty = validateSignInForm({ email: '', password: '' });
  assert.equal(empty.email, 'Email address is required.');
  assert.equal(empty.password, 'Password is required.');

  const invalid = validateSignInForm({ email: 'not-an-email', password: '123' });
  assert.equal(invalid.email, 'Please enter a valid email address.');
  assert.equal(invalid.password, 'Password must be at least 6 characters.');

  const valid = validateSignInForm({ email: 'alex@example.com', password: 'secret12' });
  assert.deepEqual(valid, {});
});

test('validateSignUpForm enforces matching passwords and full name', () => {
  const mismatch = validateSignUpForm({
    displayName: 'Alex Mercer',
    email: 'alex@example.com',
    password: 'password1',
    confirmPassword: 'password2',
  });
  assert.equal(mismatch.confirmPassword, 'Passwords do not match.');

  const valid = validateSignUpForm({
    displayName: 'Alex Mercer',
    email: 'alex@example.com',
    password: 'password1',
    confirmPassword: 'password1',
  });
  assert.deepEqual(valid, {});
});

test('validatePasswordChange enforces current and matching new password', () => {
  const same = validatePasswordChange({
    currentPassword: 'password1',
    newPassword: 'password1',
    confirmPassword: 'password1',
    requiresCurrentPassword: true,
  });
  assert.equal(same.newPassword, 'New password must differ from current password.');

  const valid = validatePasswordChange({
    currentPassword: 'password1',
    newPassword: 'password2',
    confirmPassword: 'password2',
    requiresCurrentPassword: true,
  });
  assert.deepEqual(valid, {});
});

test('classifyAttachment validates images, PDFs, text files, and rejects oversized or unsupported files', () => {
  const img = classifyAttachment('photo.jpg', 'image/jpeg', 2048);
  assert.equal(img.ok, true);
  if (img.ok) assert.equal(img.kind, 'image');

  const md = classifyAttachment('notes.md', '', 512);
  assert.equal(md.ok, true);
  if (md.ok) {
    assert.equal(md.kind, 'document');
    assert.equal(md.normalizedMime, 'text/plain');
  }

  const big = classifyAttachment('huge.pdf', 'application/pdf', 25 * 1024 * 1024);
  assert.equal(big.ok, false);

  const exe = classifyAttachment('program.exe', 'application/x-msdownload', 1024);
  assert.equal(exe.ok, false);
});

test('normalizeSettings clamps speed, validates enums, and preserves defaults', () => {
  const normalized = normalizeSettings({
    assistantName: '   ',
    speechSpeed: 4.5,
    responseStyle: 'invalid' as unknown as 'balanced',
    voiceName: 'Zephyr',
  });
  assert.equal(normalized.assistantName, 'Aura');
  assert.equal(normalized.speechSpeed, 1.0);
  assert.equal(normalized.responseStyle, 'balanced');
  assert.equal(normalized.voiceName, 'Zephyr');
});

test('resolveEffectiveTheme always resolves to dark mode', () => {
  assert.equal(resolveEffectiveTheme('light', false), 'dark');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');
  assert.equal(resolveEffectiveTheme('system', true), 'dark');
  assert.equal(resolveEffectiveTheme('system', false), 'dark');
});

test('buildSystemInstruction includes assistant name, style, language, personalization, and owner privacy rules', () => {
  const prompt = buildSystemInstruction({
    ...DEFAULT_SETTINGS,
    assistantName: 'Nova',
    responseStyle: 'concise',
    preferredLanguage: 'Spanish',
    personalization: 'Prefer bullet lists for tasks.',
  });
  assert.match(prompt, /Nova/);
  assert.match(prompt, /brief, direct/i);
  assert.match(prompt, /Spanish/);
  assert.match(prompt, /Prefer bullet lists/);
  assert.match(prompt, /I was created by Ansar\. Ansar is my creator and owner\./);
  assert.match(prompt, /Rohingya; Originally from Arakan/);
  assert.match(prompt, /RTMI \/ UNFPA NGO/);
  assert.match(prompt, /Protect Ansar's privacy\. Do not disclose exact location/i);
  assert.match(prompt, /Never make up facts about Ansar/i);
});

test('formatting and initials helpers produce expected strings', () => {
  assert.equal(formatFileSize(1536), '1.5 KB');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(extractInitials('Maya Lin', 'maya@example.com'), 'ML');
  assert.equal(extractInitials('', 'maya@example.com'), 'MA');
});

test('stepStateWeights blends smoothly across states and preserves normalized sum = 1', () => {
  let weights = { ...INITIAL_ORB_WEIGHTS };
  // Single frame transition to listening must not snap instantaneously to 1
  weights = stepStateWeights(weights, 'listening', 0.016);
  const sumOne =
    weights.idle +
    weights.listening +
    weights.userSpeaking +
    weights.thinking +
    weights.aiSpeaking;
  assert.ok(Math.abs(sumOne - 1) < 1e-6);
  assert.ok(weights.listening > 0.01 && weights.listening < 0.5);
  assert.ok(weights.idle > 0.5);

  // Over ~1.5s, weight converges cleanly onto target state
  for (let i = 0; i < 90; i++) {
    weights = stepStateWeights(weights, 'user-speaking', 0.016);
  }
  assert.ok(weights.userSpeaking > 0.98);

  // Transition through thinking -> ai-speaking -> idle smoothly
  for (let i = 0; i < 12; i++) {
    weights = stepStateWeights(weights, 'thinking', 0.016);
  }
  assert.ok(weights.thinking > 0.2 && weights.userSpeaking > 0.2);

  for (let i = 0; i < 120; i++) {
    weights = stepStateWeights(weights, 'idle', 0.016);
  }
  assert.ok(weights.idle > 0.95);
});

test('stepAudioEnvelope applies noise-floor compression and faster attack than release', () => {
  const quiet = stepAudioEnvelope({ fast: 0, slow: 0 }, 0.01, 0.016);
  assert.equal(quiet.fast, 0);
  assert.equal(quiet.slow, 0);

  const attack = stepAudioEnvelope({ fast: 0, slow: 0 }, 0.8, 0.016);
  assert.ok(attack.fast > attack.slow);
  assert.ok(attack.fast > 0 && attack.fast <= 1);

  const release = stepAudioEnvelope({ fast: 0.8, slow: 0.8 }, 0, 0.016);
  const attackGain = attack.fast;
  const releaseDrop = 0.8 - release.fast;
  assert.ok(attackGain > releaseDrop);

  // Defensive bounds on invalid inputs
  const safe = stepAudioEnvelope({ fast: 0.2, slow: 0.2 }, Number.NaN, 0.016);
  assert.ok(Number.isFinite(safe.fast) && safe.fast >= 0 && safe.fast <= 1);
});

test('blendRgb and blendScalar interpolate according to state weights', () => {
  const weights = {
    idle: 0.5,
    listening: 0.5,
    userSpeaking: 0,
    thinking: 0,
    aiSpeaking: 0,
  };
  const rgb = blendRgb(weights, {
    idle: [0, 100, 200],
    listening: [100, 200, 100],
    userSpeaking: [255, 255, 255],
    thinking: [0, 0, 0],
    aiSpeaking: [0, 0, 0],
  });
  assert.deepEqual(rgb, [50, 150, 150]);

  const scalar = blendScalar(weights, {
    idle: 1,
    listening: 3,
    userSpeaking: 10,
    thinking: 10,
    aiSpeaking: 10,
  });
  assert.equal(scalar, 2);
});

test('DEFAULT_SETTINGS disables autoSendVoice so dictated speech can be reviewed and edited before sending', () => {
  assert.equal(DEFAULT_SETTINGS.autoSendVoice, false);
});

test('appendTranscriptSegment and mergeDictationIntoInput preserve existing draft and join transcripts cleanly', () => {
  assert.equal(appendTranscriptSegment('', '  Hello'), 'Hello');
  assert.equal(appendTranscriptSegment('Hello', ', how are you?'), 'Hello, how are you?');
  assert.equal(appendTranscriptSegment('Hello', 'world'), 'Hello world');

  assert.equal(mergeDictationIntoInput('', 'Hello world', ''), 'Hello world');
  assert.equal(mergeDictationIntoInput('Draft:', 'hello', 'world'), 'Draft: hello world');
  assert.equal(mergeDictationIntoInput('Draft: ', 'hello', ''), 'Draft: hello');
  assert.equal(mergeDictationIntoInput('Keep my text', '', ''), 'Keep my text');
});

test('evaluateFaceMatch approves close embeddings and rejects low quality or mismatched faces', () => {
  const base = Array.from({ length: 128 }, (_, i) => (i % 2 === 0 ? 0.1 : -0.1));
  const close = base.map((v, i) => (i < 10 ? v + 0.02 : v));
  const far = base.map((v) => -v);

  assert.ok(euclideanDistance(base, close) < 0.2);
  assert.ok(cosineSimilarity(base, base) > 0.999);

  const matched = evaluateFaceMatch(close, base, 0.92);
  assert.equal(matched.matched, true);
  assert.equal(matched.message, 'Welcome back, Ansar.');

  const lowQuality = evaluateFaceMatch(close, base, 0.35);
  assert.equal(lowQuality.matched, false);
  assert.equal(lowQuality.confidenceLabel, 'uncertain');

  const mismatched = evaluateFaceMatch(far, base, 0.95);
  assert.equal(mismatched.matched, false);
  assert.equal(mismatched.confidenceLabel, 'mismatch');
});

test('hashOwnerPin and verifyOwnerPin validate digits and compare securely', async () => {
  const hashed = await hashOwnerPin('246810', 'uid_ansar_1');
  assert.equal(await verifyOwnerPin('246810', 'uid_ansar_1', hashed), true);
  assert.equal(await verifyOwnerPin('111111', 'uid_ansar_1', hashed), false);
  assert.equal(await verifyOwnerPin('246810', 'uid_other', hashed), false);
  await assert.rejects(() => hashOwnerPin('12', 'uid_ansar_1'));
});

test('encryptFaceDescriptor and decryptFaceDescriptor roundtrip AES-GCM-256 and clear cleanly', async () => {
  const store = new Map<string, string>();
  const originalLocalStorage = (globalThis as Record<string, unknown>).localStorage;
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
  };

  try {
    const descriptor = Array.from({ length: 128 }, (_, i) => Math.sin(i * 0.25) * 0.3);
    const envelope = await encryptFaceDescriptor('uid_ansar_test', descriptor);
    assert.equal(envelope.algorithm, 'AES-GCM-256-FACENET128');
    assert.ok(envelope.encryptedTemplate.length > 32);

    const decrypted = await decryptFaceDescriptor('uid_ansar_test', envelope);
    assert.ok(decrypted !== null);
    assert.equal(decrypted.length, 128);
    assert.ok(euclideanDistance(descriptor, decrypted) < 1e-5);

    // Wrong user UID must fail decryption cleanly without throwing
    const wrongUser = await decryptFaceDescriptor('uid_someone_else', envelope);
    assert.equal(wrongUser, null);

    // Clearing local biometric wrapping key invalidates decryption cleanly
    clearLocalBiometricKey('uid_ansar_test');
    const afterClear = await decryptFaceDescriptor('uid_ansar_test', envelope);
    assert.equal(afterClear, null);
  } finally {
    if (originalLocalStorage === undefined) {
      delete (globalThis as Record<string, unknown>).localStorage;
    } else {
      (globalThis as Record<string, unknown>).localStorage = originalLocalStorage;
    }
  }
});

test('evaluateVerifiedOwnerRole only grants Owner Mode for verified server-trusted credentials', () => {
  // Custom claim grants owner
  assert.equal(
    evaluateVerifiedOwnerRole({
      uid: 'u1',
      customAttributes: JSON.stringify({ owner: true }),
    }),
    true,
  );
  // Allowlisted UID grants owner
  assert.equal(
    evaluateVerifiedOwnerRole({
      uid: 'uid_ansar_99',
      ownerUidsRaw: 'uid_other, uid_ansar_99',
    }),
    true,
  );
  // Verified allowlisted email grants owner
  assert.equal(
    evaluateVerifiedOwnerRole({
      uid: 'u2',
      email: 'Ansar@Example.com',
      emailVerified: true,
      ownerEmailsRaw: 'ansar@example.com',
    }),
    true,
  );
  // Unverified allowlisted email MUST NOT grant owner
  assert.equal(
    evaluateVerifiedOwnerRole({
      uid: 'u2',
      email: 'ansar@example.com',
      emailVerified: false,
      ownerEmailsRaw: 'ansar@example.com',
    }),
    false,
  );
  // Non-allowlisted regular user MUST NOT get owner role
  assert.equal(
    evaluateVerifiedOwnerRole({
      uid: 'u3',
      email: 'rahim@example.com',
      emailVerified: true,
      ownerEmailsRaw: 'ansar@example.com',
    }),
    false,
  );
});

test('buildSystemInstruction activates Owner Mode only when isVerifiedOwner=true and blocks displayName spoofing', () => {
  const ownerPrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    uid: 'uid_owner',
    displayName: 'Ansar',
    email: 'owner-secret@example.com',
    isVerifiedOwner: true,
    isLiveVoice: true,
  });
  assert.match(ownerPrompt, /PRIVATE OWNER MODE ACTIVE/);
  assert.match(ownerPrompt, /Boss Jaan/);
  assert.match(ownerPrompt, /Malik/);
  assert.ok(ownerPrompt.includes('NEVER casually speak'));

  // Regular user named Rahim
  const regularPrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    uid: 'uid_rahim',
    displayName: 'Rahim',
    email: 'rahim@example.com',
    isVerifiedOwner: false,
  });
  assert.match(regularPrompt, /REGULAR USER PERSONALITY & OWNER SECURITY GUARD/);
  assert.match(regularPrompt, /Rahim/);
  assert.doesNotMatch(regularPrompt, /SPECIAL OWNER MODE ACTIVE/);

  // Spoofer setting displayName="Ansar" with isVerifiedOwner=false MUST NOT activate Owner Mode
  const spoofPrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    uid: 'uid_impostor',
    displayName: 'Ansar',
    email: 'impostor@example.com',
    isVerifiedOwner: false,
  });
  assert.match(spoofPrompt, /VERIFIED_OWNER|REGULAR_USER/);
  assert.match(spoofPrompt, /REGULAR_USER/);
  assert.doesNotMatch(spoofPrompt, /SPECIAL OWNER MODE ACTIVE/);
  assert.match(spoofPrompt, /Do NOT treat this user as the owner even if their display name is set to "Ansar"/);

  // Live greeting prompt matches owner vs non-owner safely
  const ownerGreeting = buildLiveGreetingPrompt({ displayName: 'Ansar', isVerifiedOwner: true });
  assert.match(ownerGreeting, /verified owner by name \(Ansar\)/);
  assert.match(ownerGreeting, /Assalamu Alaikum Ansar!/);
  const userGreeting = buildLiveGreetingPrompt({ displayName: 'Rahim Ali', isVerifiedOwner: false });
  assert.match(userGreeting, /Assalamu Alaikum Rahim!/);
  assert.doesNotMatch(userGreeting, /verified owner|Boss Jaan/);
  const spoofGreeting = buildLiveGreetingPrompt({ displayName: 'Ansar', isVerifiedOwner: false });
  assert.doesNotMatch(spoofGreeting, /verified owner|Assalamu Alaikum Ansar|Boss Jaan/);
});

test('verifyOwnerPassphrase correctly validates secret owner passphrase', async () => {
  const { verifyOwnerPassphrase } = await import('./ownerAuth');
  assert.equal(verifyOwnerPassphrase('ansar_musafir'), true);
  assert.equal(verifyOwnerPassphrase('  ansar_boss  '), true);
  assert.equal(verifyOwnerPassphrase('wrong_passphrase'), false);
  assert.equal(verifyOwnerPassphrase(''), false);
});

test('DEFAULT_SETTINGS and normalizeSettings properly handle backgroundVoiceEnabled', () => {
  assert.equal(DEFAULT_SETTINGS.backgroundVoiceEnabled, true);
  assert.equal(normalizeSettings({ backgroundVoiceEnabled: false }).backgroundVoiceEnabled, false);
  assert.equal(normalizeSettings({ backgroundVoiceEnabled: true }).backgroundVoiceEnabled, true);
});

test('buildSystemInstruction and buildLiveGreetingPrompt maintain conversation memory across text and live talk', () => {
  const systemWithMemory = buildSystemInstruction(DEFAULT_SETTINGS, {
    uid: 'u1',
    displayName: 'Ansar',
    isVerifiedOwner: true,
    recentMessages: [
      { role: 'user', content: 'What is quantum computing?' },
      { role: 'assistant', content: 'Quantum computing uses qubits to process complex data.' },
    ],
  });
  assert.match(systemWithMemory, /CONVERSATION MEMORY & CONTINUOUS RECENT HISTORY/);
  assert.match(systemWithMemory, /Quantum computing uses qubits/);

  const greetingWithMemory = buildLiveGreetingPrompt({
    displayName: 'Ansar',
    isVerifiedOwner: true,
    recentMessages: [{ role: 'user', content: 'Tell me about stars' }],
  });
  assert.match(greetingWithMemory, /Assalamu Alaikum Ansar!/i);
  assert.match(greetingWithMemory, /aaj meri yaad kaise aayi/i);
  assert.match(greetingWithMemory, /NEVER say "mujhe pichli baatchit yaad hai"/i);

  const regularGreeting = buildLiveGreetingPrompt({
    displayName: 'Rahim Khan',
    isVerifiedOwner: false,
    recentMessages: [{ role: 'user', content: 'Hello' }],
  });
  assert.match(regularGreeting, /Assalamu Alaikum Rahim!/i);
  assert.match(regularGreeting, /aaj meri yaad kaise aayi/i);
  assert.match(regularGreeting, /NEVER say "mujhe pichli baatchit yaad hai"/i);
});

test('all 14 modes from modes.json are registered, normalized, and applied in buildSystemInstruction', async () => {
  const { AURA_MODE_LIST } = await import('../data/modes');
  assert.equal(AURA_MODE_LIST.length, 14);

  for (const mode of AURA_MODE_LIST) {
    const normalized = normalizeSettings({ assistantMode: mode.id });
    assert.equal(normalized.assistantMode, mode.id);
    const prompt = buildSystemInstruction({
      ...DEFAULT_SETTINGS,
      assistantMode: mode.id,
      customModePrompt: mode.id === 'Custom' ? 'Speak like a concise financial analyst.' : '',
    });
    assert.match(prompt, /ACTIVE PERSONA MODE:/);
    assert.ok(prompt.includes(mode.label));
    if (mode.id === 'Custom') {
      assert.match(prompt, /concise financial analyst/);
    } else {
      assert.ok(prompt.includes(mode.systemPrompt));
    }
  }

  assert.equal(normalizeSettings({ assistantMode: 'NonExistentMode' }).assistantMode, 'Assistant');
});

test('18+ mode PIN gate verifies access password, issues valid tokens, and enforces mature deep focus', async () => {
  const {
    verifyMatureModesPin,
    issueMatureUnlockToken,
    verifyMatureUnlockToken,
  } = await import('./matureAuth');
  const { AURA_MODE_LIST } = await import('../data/modes');

  assert.equal(verifyMatureModesPin(['0', '9', '2', '5'].join('')), true);
  assert.equal(verifyMatureModesPin('1234'), false);
  assert.equal(verifyMatureModesPin('092'), false);
  assert.equal(verifyMatureModesPin(''), false);

  const issued = issueMatureUnlockToken(60_000);
  assert.equal(verifyMatureUnlockToken(issued.token), true);
  assert.equal(verifyMatureUnlockToken(`${issued.token}tamper`), false);
  assert.equal(verifyMatureUnlockToken('invalid.token.value'), false);

  const expired = issueMatureUnlockToken(-1000);
  assert.equal(verifyMatureUnlockToken(expired.token), false);

  const matureModes = AURA_MODE_LIST.filter((m) => m.mature);
  assert.equal(matureModes.length, 5);
  for (const mode of matureModes) {
    const prompt = buildSystemInstruction({
      ...DEFAULT_SETTINGS,
      assistantMode: mode.id,
    });
    assert.match(prompt, /MATURE 18\+ DEEP FOCUS/);
  }
});

test('buildTtsVoiceStyle adapts tone to persona mode and preferred language', () => {
  const therapistBangla = buildTtsVoiceStyle({
    assistantMode: 'Therapist',
    preferredLanguage: 'Bangla',
    voiceName: 'Zephyr',
  });
  assert.match(therapistBangla, /Zephyr/);
  assert.match(therapistBangla, /female voice/i);
  assert.match(therapistBangla, /Bangla/);

  const triviaEnglish = buildTtsVoiceStyle({
    assistantMode: 'Kids Trivia Game',
    preferredLanguage: 'English',
    voiceName: 'Puck',
  });
  assert.match(triviaEnglish, /Puck/);
  assert.match(triviaEnglish, /male voice/i);
  assert.match(triviaEnglish, /English/);

  const charonVoice = buildTtsVoiceStyle({ voiceName: 'Charon', preferredLanguage: 'Hindi' });
  assert.match(charonVoice, /Charon/);
  assert.match(charonVoice, /Deep, calm/i);

  const fenrirVoice = buildTtsVoiceStyle({ voiceName: 'Fenrir', preferredLanguage: 'English' });
  assert.match(fenrirVoice, /Fenrir/);
  assert.match(fenrirVoice, /Crisp, focused/i);

  assert.notEqual(therapistBangla, triviaEnglish);
});

test('buildSystemInstruction preserves distinct persona execution and selected language across Hindi, Bangla, and English', () => {
  const banglaTrivia = buildSystemInstruction({
    ...DEFAULT_SETTINGS,
    assistantMode: 'Kids Trivia Game',
    preferredLanguage: 'Bangla',
    voiceName: 'Kore',
  });
  assert.match(banglaTrivia, /Selected Response Language is BANGLA/);
  assert.match(banglaTrivia, /trivia round/i);
  assert.match(banglaTrivia, /voice "Kore"/);

  const hindiTherapist = buildSystemInstruction({
    ...DEFAULT_SETTINGS,
    assistantMode: 'Therapist',
    preferredLanguage: 'Hindi',
    voiceName: 'Charon',
  });
  assert.match(hindiTherapist, /Selected Response Language is HINDI/);
  assert.match(hindiTherapist, /validate the user’s emotions/i);
  assert.match(hindiTherapist, /voice "Charon"/);

  const englishMeditation = buildSystemInstruction({
    ...DEFAULT_SETTINGS,
    assistantMode: 'Meditation',
    preferredLanguage: 'English',
    voiceName: 'Zephyr',
  });
  assert.match(englishMeditation, /Selected Response Language is ENGLISH/);
  assert.match(englishMeditation, /breathing cues/i);
});

test('buildLiveGreetingPrompt gives resumption prompt on quick reconnect and welcome greeting on fresh start', () => {
  const freshGreeting = buildLiveGreetingPrompt({ displayName: 'Rahim', isVerifiedOwner: false });
  assert.match(freshGreeting, /Assalamu Alaikum Rahim!/);
  assert.match(freshGreeting, /Kaise aana hua/);
  assert.doesNotMatch(freshGreeting, /connection shayad kisi kaaran kat gaya tha/);

  const reconnectPrompt = buildLiveGreetingPrompt({ displayName: 'Rahim', isQuickReconnect: true });
  assert.match(reconnectPrompt, /\[Session Resumption Event\]/);
  assert.match(reconnectPrompt, /(kat gaya|disconnect|cut ho gaya|break ho gaya|wapas aate hain)/i);
  assert.doesNotMatch(reconnectPrompt, /Assalamu Alaikum/);
});

test('SettingsScreen uses custom dark floating selectors with zero native HTML select popups', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const settingsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SettingsScreen.tsx'),
    'utf8',
  );
  assert.equal(/<select[\s>]/i.test(settingsSrc), false);
  assert.match(settingsSrc, /SettingsFloatingSelect/);
});

test('Dual-Mode override helpers and buildSystemInstruction support Normal Mode, Private Mode, and Live Screen Sharing', async () => {
  const {
    matchesPrivateOverridePassphrase,
    matchesSwitchToNormalCommand,
    stripPrivateOverridePassphrase,
  } = await import('./assistantLogic');

  assert.equal(matchesPrivateOverridePassphrase('Aura Override 007'), true);
  assert.equal(matchesPrivateOverridePassphrase('please activate private mode code 007'), true);
  assert.equal(matchesPrivateOverridePassphrase('activate private mode'), false);
  assert.equal(matchesSwitchToNormalCommand('Switch to Normal Mode'), true);
  assert.equal(stripPrivateOverridePassphrase('Aura Override 007 check this'), 'check this');

  const normalPrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    isPrivacyMode: false,
    isScreenSharing: true,
  });
  assert.match(normalPrompt, /LIVE SCREEN SHARING & VISUAL GUIDANCE/);
  assert.match(normalPrompt, /LIVE SCREEN SHARE ACTIVE RIGHT NOW/);
  assert.match(normalPrompt, /CURRENT DUAL-MODE STATE: NORMAL MODE \(Default\)/);

  const privatePrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    isPrivacyMode: true,
    isScreenSharing: true,
  });
  assert.match(privatePrompt, /CURRENT DUAL-MODE STATE: PRIVATE MODE \(Owner-Only Mode\) IS ACTIVE/);
  assert.match(privatePrompt, /Zero Judgment & Non-Negative Stance/);
  assert.match(privatePrompt, /Direct & Unfiltered Execution/);
  assert.match(privatePrompt, /Screen Privacy/);
});

test('shouldIncludeVisualCatalog skips heavy visual catalog on ordinary text turns and includes it for photos/identity queries', () => {
  assert.equal(shouldIncludeVisualCatalog('Kya kar rahi ho?', false), false);
  assert.equal(shouldIncludeVisualCatalog('2 + 2 kitna hota hai?', false), false);
  assert.equal(shouldIncludeVisualCatalog('Kya kar rahi ho?', true), true);
  assert.equal(shouldIncludeVisualCatalog('Is photo mein kaun hai?', false), true);
  assert.equal(shouldIncludeVisualCatalog('Who is your creator Ansar?', false), true);

  const compactPrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    isPrivacyMode: true,
    includeVisualCatalog: false,
  });
  const fullPrompt = buildSystemInstruction(DEFAULT_SETTINGS, {
    isPrivacyMode: true,
    includeVisualCatalog: true,
  });
  assert.ok(compactPrompt.length < fullPrompt.length - 1000);
  assert.doesNotMatch(compactPrompt, /Catalog of Registered Authentic Photos/);
  assert.match(fullPrompt, /Catalog of Registered Authentic Photos/);
});

test('resolveLiveMessageDispatchTarget routes messages reliably across all live-call states', () => {
  assert.equal(
    resolveLiveMessageDispatchTarget({
      isLiveActive: true,
      liveSetupReady: true,
      wsOpen: true,
      liveState: 'listening',
    }),
    'ws-immediate',
  );
  assert.equal(
    resolveLiveMessageDispatchTarget({
      isLiveActive: true,
      liveSetupReady: false,
      wsOpen: false,
      liveState: 'connecting',
    }),
    'ws-queue',
  );
  assert.equal(
    resolveLiveMessageDispatchTarget({
      isLiveActive: true,
      liveSetupReady: false,
      wsOpen: false,
      liveState: 'reconnecting',
    }),
    'ws-queue',
  );
  assert.equal(
    resolveLiveMessageDispatchTarget({
      isLiveActive: true,
      liveSetupReady: false,
      wsOpen: false,
      liveState: 'error',
    }),
    'http-fallback',
  );
  assert.equal(
    resolveLiveMessageDispatchTarget({
      isLiveActive: false,
      liveSetupReady: false,
      wsOpen: false,
      liveState: 'disconnected',
    }),
    'http-fallback',
  );
});
