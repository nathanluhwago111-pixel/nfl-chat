# Chatter Security Specification

## 1. Data Invariants

1. **PII Isolation**: User email addresses and private preferences live strictly in `/users/{userId}/private/info`, readable and writable only by `request.auth.uid == userId`. Public `/users/{userId}` profiles contain no email, phone, or address.
2. **Chat Membership Gate**: A user can only read, list, or write to `/chats/{chatId}` and its subcollections (`members`, `messages`, `media`) if `request.auth.uid` is present in the parent chat's bounded `memberIds` array (`size() <= 20`).
3. **Immutable Ownership & Timestamps**: `uid`, `createdBy`, `senderId`, `userId`, `callerId`, `calleeId`, `chatId`, and `createdAt` can never be reassigned on update. `createdAt` and `updatedAt` must equal `request.time`.
4. **Strict Payload Boundaries**: Every string and array field enforces `.size()` limits to prevent 1MB document poisoning and quota exhaustion. All IDs match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars).
5. **Action-Based Updates & Shadow Field Blocking**: Every `create` enforces `hasAll` + `hasOnly`. Every `update` wraps validation in `isValid[Entity](incoming())` and uses `affectedKeys().hasOnly(...)`.
6. **Call Terminal State Locking**: Once a `/calls/{callId}` document transitions to `ended`, `declined`, or `missed`, no further updates are permitted.
7. **Media Payload Cap**: Voice notes and compressed images stored in `/chats/{chatId}/media/{mediaId}` and `/statuses/{statusId}` are strictly capped at `350000` characters (~260KB binary).

## 2. Dirty Dozen Payloads (Must Return PERMISSION_DENIED)

1. **Cross-user PII Read**: `GET /users/alice/private/info` as `bob`.
2. **Profile Impersonation**: `CREATE /users/alice` with `uid: "alice"` as `bob`.
3. **Shadow Field Injection on Profile**: `UPDATE /users/bob` with `{ displayName: "Bob", isAdmin: true }`.
4. **Non-member Chat Snooping**: `GET /chats/chat_1/messages/msg_1` as `mallory` (not in `memberIds`).
5. **Blanket Chat Listing**: `LIST /chats` without `where('memberIds', 'array-contains', auth.uid)`.
6. **Sender Spoofing**: `CREATE /chats/chat_1/messages/msg_2` with `senderId: "alice"` as `bob`.
7. **Fake Timestamp**: `CREATE /chats/chat_1/messages/msg_3` with `createdAt: "2020-01-01T00:00:00Z"`.
8. **Editing Another User's Message**: `UPDATE /chats/chat_1/messages/msg_from_alice` changing `text` as `bob`.
9. **Oversized ID Poisoning**: `CREATE /statuses/<1500 char string>` as `bob`.
10. **Status Hijack**: `DELETE /statuses/status_from_alice` as `bob`.
11. **Call Eavesdropping**: `GET /calls/call_1/callerCandidates/c1` as `mallory` (not in `participantIds`).
12. **Resurrecting Ended Call**: `UPDATE /calls/call_ended` setting `status: "active"` as `alice`.
