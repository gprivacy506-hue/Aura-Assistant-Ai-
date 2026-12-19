# Firestore Security Specification

## 1. Data Invariants
1. Every document under `/users/{userId}` belongs strictly to the authenticated user whose `request.auth.uid == userId`.
2. PII (`email`, `displayName`, `photoURL`) is isolated inside `/users/{userId}` and is never readable by any other user (`allow list` on `/users` is denied).
3. All document IDs (`userId`, `settingId`, `messageId`, `fileId`, `biometricId`) must match `^[a-zA-Z0-9_\-]+$` with `size() <= 128`.
4. All strings have explicit `.size()` caps, and `attachmentNames` is bounded to `<= 5` items with first-element type checks.
5. `uid` / `userId` and `createdAt` are immutable once created; `updatedAt` and `createdAt` must equal `request.time`.
6. Updates are partitioned into explicit allowed key sets via `incoming().diff(existing()).affectedKeys().hasOnly(...)` and always validate the entire resulting document through `isValid*()`.
7. Encrypted owner biometric templates live exclusively under `/users/{userId}/biometrics/{biometricId}`, isolated from user settings/chat messages and strictly owner-only.

## 2. Adversarial "Dirty Dozen" Payloads Blocked by Rules
1. Unauthenticated read/write to `/users/{userId}` -> `PERMISSION_DENIED`.
2. Cross-user read on `/users/victimUid` by `attackerUid` -> `PERMISSION_DENIED`.
3. Cross-user list query on `/users` collection -> `PERMISSION_DENIED`.
4. Shadow update adding `isAdmin: true` to `/users/{userId}` -> `PERMISSION_DENIED` (`hasOnly` rejects ghost key).
5. Identity spoofing creating `/users/{attackerUid}/messages/{id}` with `userId: "victimUid"` -> `PERMISSION_DENIED`.
6. Resource poisoning injecting >32,000 char string into `ChatMessage.content` -> `PERMISSION_DENIED`.
7. Invalid document ID containing path-like characters or >128 chars -> `PERMISSION_DENIED`.
8. Unbounded array injection (`attachmentNames` with 100 items) -> `PERMISSION_DENIED`.
9. Type poisoning changing `speechSpeed` to a string or `notificationsEnabled` to a string -> `PERMISSION_DENIED`.
10. Timestamp tampering setting `createdAt` in the past instead of `request.time` -> `PERMISSION_DENIED`.
11. Immutable field mutation changing `createdAt` or `uid` on update -> `PERMISSION_DENIED`.
12. Enum tampering setting `ChatMessage.role` to `"system"` instead of `"user"`/`"assistant"` -> `PERMISSION_DENIED`.
