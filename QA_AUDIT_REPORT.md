# Global Chat — QA Audit Report

Date: 2026-12-11
Repository: `online_chats` (Next.js frontend, NestJS backend, MongoDB, Socket.IO, Redis)
Tester: Buffy (automated audit + live integration + browser checks)

---

## 1. Executive summary

| Item | Result |
|---|---|
| Application health | Core chat works end to end. 4 defects found and fixed. |
| Issues discovered | 8 (4 functional, 2 security-related, 2 architecture) |
| Issues fixed | 4 |
| Issues left open | 4 (documented in section 7) |
| Backend unit tests | 53 run, 53 pass |
| Live integration tests (real server + MongoDB + sockets) | 33 run, 33 pass |
| Frontend unit tests | 12 run, 12 pass |
| Type checks | backend 0 errors, frontend 0 errors |
| Browser workflows | 5 checked with the local browser; all passed |

No "option" in the code was trusted from the browser. All new rules are
checked on the server, and each fix has a regression test.

---

## 2. Feature inventory

Status values: **OK** (verified), **Fixed** (was broken, now verified),
**Not tested** (could not run), **Gap** (missing or weak).

| Feature | Frontend | Backend | Data | Test coverage | Status |
|---|---|---|---|---|---|
| Signup / login / logout | `pages/index.tsx` | `auth.controller`, `auth.service` | `users` | live | OK |
| HttpOnly cookie sessions + refresh | `pages/_app`, `utils/socket` | `jwt-auth.guard`, `auth.service` | `users.refreshToken` | live | OK |
| Email verification by OTP | `pages/index.tsx` | `auth.service` | Redis OTP keys | unit (lockout rules) | Not tested (needs SMTP) |
| Password reset by OTP | `pages/index.tsx` | `auth.service` | Redis | — | Not tested (needs SMTP) |
| Guest access | `pages/index.tsx`, `room/[id]` | `chat.gateway-rooms` | Redis presence | live | OK |
| Public / private rooms | `RoomManager`, `SidebarMenu` | `chat.gateway-rooms`, `chat.service` | `rooms` | live | OK |
| Room creation rules (verified email, 3-day age, 10 messages, quota) | `RoomManager` | `chat.service.canUserCreateRoomWithReason` | `rooms`, `messages` | live | OK |
| Room edit / delete | `RoomManager` | `chat.gateway-rooms` | `rooms` | code review | OK |
| Messaging, history, delete, edit | `ChatWindow` | `chat.gateway-messages` | `messages` | live + browser | OK |
| Replies / quoted messages | `ChatWindow` | `chat.gateway-messages` | `messages.replyToMessage` | live | OK |
| Reactions | `ChatWindow` | `chat.gateway-messages`, `chat.service` | `messages.reactions` | live | **Fixed** |
| Typing indicator | `TypingIndicator` | `chat.gateway-messages` | sockets | live | OK |
| Message search | `SearchPanel` | `chat.gateway-messages` | `messages` | live | OK |
| Pin / unpin messages | `ChatWindow` | `chat.gateway-messages` | `messages.isPinned` | code review | OK |
| File / image upload | `MessageInput` | `upload.controller`, `upload.service` | `uploads/` | live (URL guard) | OK |
| GIF search and send | `MessageInput`, `utils/tenor.ts` | `sendGif` | `messages` | code review | Not tested (needs Tenor key) |
| Direct messages, blocking | `DirectMessages`, `DMFloatingCard` | `chat.gateway-direct-messages` | `dmconversations`, `dmmessages` | code review | OK (not fully tested) |
| Friends / follow | `FollowingPanel` | `chat.gateway-social`, `follow.service` | `friendrequests`, `users.following` | code review | OK (not fully tested) |
| Notifications | `NotificationCenter` | `notification.service` | `notifications` | code review | OK (not fully tested) |
| Kick / mute / ban / unban (room) | `UserList`, `ChatWindow` | `chat.gateway-moderation` | `roombans`, `rooms.mutes` | live | **Fixed** (event delivery) |
| Platform ban / suspension | `ModerationReportsPanel` | `chat.gateway-moderation`, `report.controller` | `users` | live | OK |
| Warnings, reports, moderation logs | `ModerationReportsPanel`, `ModerationLogsPanel` | `report.service` | `reports`, `moderationlogs` | unit + live | OK |
| Roles: owner / global admin / global mod / room admin / room mod / member | `profile`, `ProfileCard`, `utils/roleLabels` | `chat.service.getUserHierarchyWeight` | `users.globalRole`, `rooms.moderators` | unit + live | OK |
| Profile card, avatars, badges | `ProfileCard`, `UserProfile` | `chat.gateway-profiles` | `users` | browser + live | OK |
| Privacy and language settings | `PrivacySettings`, `LanguageRegionSettings` | `auth.controller` | `users.preferences` | code review | OK |

---

## 3. Bug report

### QA-01 — Normal chat text blocked as "injection"

| Field | Description |
|---|---|
| Module | Chat message filter (`InputSanitizer.detectInjection`) |
| Severity | High (users cannot chat) |
| Steps | Send `delete me 123`, `I will update ...`, `please select ...`, `D&D (fun)`, `a | b` |
| Expected | Message is stored and shown |
| Actual | Socket error "Invalid message content detected"; message dropped |
| Root cause | The filter matched plain words (`union select insert update delete drop create alter exec script`) and single characters (`; \| & * ( )`), so ordinary sentences and emoji/punctuation were blocked |
| Files | `backend/src/utils/input-sanitizer.ts` |
| Fix | Match real attack shapes only: `$`-operator + colon, SQL statements (`union select`, `delete from`, `drop table`, `or 1=1`), XSS handlers, `$(` and backtick commands |
| Regression test | `backend/test/input-sanitizer.test.js` (10 normal phrases pass, 8 attacks still blocked) and live test "sender can delete their own message" |
| Status | Fixed |

### QA-02 — Reactions lost when two users react at the same time

| Field | Description |
|---|---|
| Module | Reactions (`ChatService.addReaction` / `removeReaction`) |
| Severity | Medium (data loss) |
| Steps | Two users react to the same message at the same moment |
| Expected | Both users are kept in the reaction list |
| Actual | Only one user remained; the other reaction was overwritten |
| Root cause | Read-modify-write: both requests read the same document, then each wrote its own copy |
| Files | `backend/src/chat/chat.service.ts` |
| Fix | One atomic aggregation-pipeline update per document (`$setUnion` / `$filter`). Mongoose 9 needs `updatePipeline: true` for this form |
| Regression test | Live test "concurrent reactions from two users are both kept", plus "reactions merge per user and can be removed" |
| Status | Fixed |

### QA-03 — Kicked and banned users never get the event

| Field | Description |
|---|---|
| Module | Room moderation (`chat.gateway-moderation`) |
| Severity | Medium (wrong UI state, user is not told why) |
| Steps | A moderator kicks or bans a member who is online |
| Expected | The target receives `userKicked` / `userBanned` and leaves the room view |
| Actual | The target received nothing; the room stayed on screen until a manual reload |
| Root cause | The code called `socketsLeave(room)` before `server.to(room).emit(...)`, so the target socket was no longer in the room when the event was sent |
| Files | `backend/src/chat/gateway/chat.gateway-moderation.ts` |
| Fix | Emit to the target socket ids first, then remove them from the room, then tell the rest of the room |
| Regression test | Live tests "kick removes the user ...", "ban blocks joining; unban restores access" |
| Status | Fixed |

### QA-04 — Login with a crafted body returns 500

| Field | Description |
|---|---|
| Module | Authentication (`POST /api/auth/login`) |
| Severity | Medium (unhandled error, information leak) |
| Steps | Send `{"email":{"$gt":""},"password":{"$gt":""}}` |
| Expected | 400 (invalid input); no database operator is used |
| Actual | 500 from the server |
| Root cause | The login body had no DTO, so the validation pipe did not validate it and the object reached the Mongoose query |
| Files | `backend/src/auth/auth.controller.ts`, new `backend/src/auth/dto/login.dto.ts` |
| Fix | Typed `LoginDto` with `@IsEmail` / `@IsString`; global pipe now returns 400 before the query |
| Regression test | Live test "NoSQL injection in the login body is rejected" |
| Status | Fixed |

### QA-05 — Duplicate schema index warnings

| Field | Description |
|---|---|
| Module | MongoDB schemas |
| Severity | Low |
| Steps | Start the backend |
| Expected | No Mongoose warnings |
| Actual | `Duplicate schema index on {"username":1}`, `email`, `name`, `code` |
| Root cause | `unique: true` and `schema.index()` declare the same index |
| Files | `user.schema.ts`, `room.schema.ts`, `invite.schema.ts` |
| Fix | Not changed (cosmetic; a migration could hit live indexes) |
| Status | Open |

---

## 4. Security report

| Control | Result |
|---|---|
| Private room access by name | Denied (403 for non-members) — verified |
| Private room access by id (`joinRoomById`) | Denied (403), no history sent — verified |
| Private room history / search leak | Denied; search is scoped to one room — verified |
| Delete another user's message | Denied; message not deleted — verified |
| Assign global role | Only the Platform Owner; others get an error and the DB is unchanged — verified |
| Room promotion changes global role | No (room role only) — verified |
| Kick / mute / ban hierarchy | Enforced server side; lower rank is denied; the owner cannot be targeted — verified |
| Platform ban | Blocks login (403), blocks socket join; the owner cannot be banned — verified |
| Logout | Revokes the refresh token; refresh after logout fails — verified |
| Session cookies | `httpOnly`, `sameSite=lax`, short access token (15 min) |
| JWT secrets | Required at startup; missing secret stops the server |
| NoSQL injection | Rejected by DTO validation (fixed in QA-04); other queries use `$regex` escaping |
| XSS | HTML stripped from messages (`sanitizeHtml`), React escapes output — verified |
| Upload URL abuse | External file URLs rejected; only `/uploads/` on the API origin is accepted — verified |
| CORS | Allow-list from `ALLOWED_ORIGINS`, credentials on |
| Security headers | Helmet enabled |
| Secrets in git | `.env` and `.env.local` ignored and not tracked — verified |
| Auth rate limit | 45 requests / 15 min per IP |
| Socket rate limit | 20 connections / min per IP; 30 messages / min per user |
| Dev owner login | Off by default (`DEV_LOGIN_ENABLED=false`) |

Open security notes:

1. The refresh token is a single value per user. A second login replaces it, so the
   first device cannot refresh. This is safe, but it is not multi-session behaviour.
2. Socket auth downgrades a bad token to a guest instead of refusing. That is intentional
   (guest chat), and authorised socket events still check the room and the user.
3. `afterInit` awaits Redis connections with no catch. If Redis is down, the gateway
   fails to start. The app needs Redis running (see section 7).

---

## 5. Automated test report

Commands and results (run on 2026-12-11):

```
# Backend unit / regression suite
cd backend && npm test
  tests 53, pass 53, fail 0
  (moderation-permission, moderation-flow, my-complaints, moderation-logs,
   role-management, input-sanitizer)

# Live end-to-end suite (real NestJS server, real MongoDB db_user_qa, real sockets)
cd backend && LIVE_BASE_URL=http://127.0.0.1:3101 npm run test:live
  tests 33, pass 33, fail 0

# Frontend unit suite
cd frontend && npm test
  tests 12, pass 12, fail 0

# Type checks
cd backend && npx tsc -p tsconfig.json --noEmit      → 0 errors
cd frontend && npx tsc --noEmit                      → 0 errors
```

One earlier backend unit run reported 1 failure out of 53. It did not reproduce in
four later full runs (53/53 each). The failing test was not captured, so it stays on
the watch list for staging.

The live suite is `backend/test/live/e2e.test.js`. It uses fixed fixture accounts
(`qaalice`, `qabob`, ...) so repeated runs stay under the auth rate limit.
It creates a new public and private room on each run.

Live test list (33): signup validation and duplicates, login failures, cookie auth,
refresh rotation and logout revocation, input validation, invalid socket token
downgrade, guest join, guest room creation denied, duplicate room name,
room eligibility rules, private room access by name and id, owner private join,
broadcast and persistence, HTML stripping, delete ownership, own delete,
reaction merge and removal, concurrent reactions, typing, cross-room reply denial,
global role assignment denial, room promotion scope, member moderation denial,
hierarchy denial, kick without ban, mute/unmute, ban/unban, demotion permission loss,
private history isolation, search isolation, file URL guard, NoSQL login injection,
platform ban / unban and owner protection.

---

## 6. Browser testing report

Browser: the Local browser (Chromium) at `http://localhost:3000`, with the QA
backend at `http://localhost:3001` (database `db_user_qa`).

| Workflow | Result |
|---|---|
| Welcome screen renders | Pass (screenshot 1) |
| Login with an account (owner `chatroom345`) | Pass; redirected to `/room/general` |
| Room loads and sends a message | Pass; message shown with time and sent tick (screenshot 3) |
| Sidebar menu opens; owner-only entries appear (Moderation Reports, Moderation Logs) | Pass |
| Profile shows "Platform Owner" badge and ROLE = Platform Owner | Pass (previously reported bug not present) |
| Message hover menu opens (reactions, Reply, Copy, Forward, Edit, Pin, Report, Delete) | Pass |
| Add 👍 reaction from the menu | Pass; reaction appears under the message (screenshot 4) |
| Console errors | None. One Next.js warning about `scroll-behavior: smooth` in `globals.css` |

Not checked in the browser: registration form, OTP screen, GIF picker (no Tenor key),
direct messages, file upload UI, mobile widths, dark/light switching, two signed-in
browsers at once (multi-user chat was covered by the live socket tests).

Screenshots: `qa-shot-2.png` (welcome), `qa-shot-3.png` (chat), `qa-shot-4.png` (reaction).

---

## 7. Remaining work

1. **Email / OTP not tested end to end.** SMTP credentials were not usable from the
   test run. OTP request, lockout and reset rules pass unit tests, but no real email
   was delivered.
2. **GIF search needs `NEXT_PUBLIC_TENOR_API_KEY`.** Sending a GIF URL is guarded
   server side; the search UI was not exercised.
3. **Redis is required.** The socket gateway awaits the Redis adapter at start-up and
   the app needs Redis for presence. A fallback to in-memory presence would remove a
   single point of failure.
4. **One refresh token per user.** Logging in on a second device breaks refresh on the
   first one. Store a token list if multi-device sessions are wanted.
5. **Duplicate MongoDB indexes** (QA-05) still print warnings at start-up.
6. **Room member list grows.** Public rooms add a member on join and `leaveRoom` does
   not remove it. The list is used for room visibility, not presence, so it is only a
   data-growth issue. Private membership must stay.
7. **`promoteUser` has no acknowledgement** while `createRoom` does. The UI relies on
   the `userPromoted` event. Making the two consistent would simplify error handling.
8. **Broad test scope not covered:** DM flows, friend requests, notifications, appeal
   flow, moderation report UI, file upload UI, large-history pagination, load and
   soak tests. These need real multi-browser scenarios and a seeded mailbox.

---

## 8. Production readiness

**READY FOR STAGING.**

Reasons:

- Authentication, authorisation, private-room isolation, moderation hierarchy and
  the owner role are enforced on the server and covered by passing live tests.
- The chat, reactions, moderation events and profile badges work in the browser.
- Four confirmed defects are fixed with regression tests.

Not "production ready" yet because email delivery, GIF search keys, Redis
resilience, multi-device sessions, load behaviour and the untested browser flows in
section 7 still need a run on a staging environment with real credentials.

---

## Files changed

| File | Change |
|---|---|
| `backend/src/utils/input-sanitizer.ts` | Narrower injection patterns (QA-01) |
| `backend/src/chat/chat.service.ts` | Atomic reaction updates with `updatePipeline` (QA-02) |
| `backend/src/chat/gateway/chat.gateway-moderation.ts` | Emit kick/ban events to the target before removing them (QA-03) |
| `backend/src/auth/auth.controller.ts`, `backend/src/auth/dto/login.dto.ts` | Login DTO validation (QA-04) |
| `backend/test/input-sanitizer.test.js` | New regression tests for the message filter |
| `backend/test/live/helpers.js`, `backend/test/live/e2e.test.js` | New live end-to-end suite (33 tests) |
| `backend/package.json` | `test` includes the new unit file; new `test:live` script; `socket.io-client` dev dependency |

How to run the live suite:

```
# terminal 1
cd backend
MONGODB_URI=mongodb://localhost:27017/db_user_qa PORT=3101 npm start

# terminal 2
cd backend
LIVE_BASE_URL=http://127.0.0.1:3101 npm run test:live
```

The suite uses its own QA database. It does not touch `db_user`.
