# Global Chat — QA Phase 2 Follow-up Report

Date: 2026-12-11
Repository: `online_chats` (Next.js frontend, NestJS backend, MongoDB, Socket.IO, Redis)
Scope: follow-up to `QA_PHASE_2_REPORT.md`. This report covers the defects found
in code review after Phase 2, the fixes made, and the full test run.

## 1. Summary

| Item | Result |
|---|---|
| Backend unit tests | 53 run, 53 pass |
| Phase 1 live tests | 33 run, 33 pass |
| Phase 2 live tests | 54 run, 54 pass (was 51, plus 3 new) |
| Performance tests | 5 run, 5 pass |
| Frontend unit tests | 12 run, 12 pass |
| Playwright E2E tests | 9 run, 9 pass |
| Type checks | backend 0 errors, frontend 0 errors |
| Defects fixed in this follow-up | 1 |
| Regression tests added | 3 |

## 2. Previously fixed defects (Phase 2)

These were fixed and tested in Phase 2 and remain fixed.

| # | Severity | Defect | Fix |
|---|---|---|---|
| 1 | Critical | Any logged-in socket could read and write another pair's DM conversation by using its id | Participant check on every DM event in `chat.gateway-direct-messages.ts` |
| 2 | High | Stored XSS through `displayName` and `bio`; avatar and cover accepted any URI | Strip HTML, bound length, allow only `/uploads/` or HTTPS |
| 3 | High | Password reset always failed: wrong OTP regular expression | Corrected `/^\d{6}$/` in `auth.service.ts` |
| 4 | Medium | A banned or suspended user could not reach the appeal route | Allow the `/appeals` prefix in `jwt-auth.guard.ts` |
| 5 | Medium | Leaving a public room kept the membership | Remove membership on leave for public rooms |
| 6 | Medium | A `platform_ban` appeal could not find the banning moderator | Include `platform_ban` in the log lookup in `appeal.service.ts` |
| 7 | Low | Two quick DM reactions could overwrite each other | Single atomic update in `chat.service.ts` |

## 3. Newly fixed defects (this follow-up)

| # | Severity | Defect | Fix | Test |
|---|---|---|---|---|
| 8 | High | `handleDeleteDMMessage` and `handleEditDMMessage` did not call `canAccessDM()`. A client could target a message by id while supplying another conversation id, and the gateway broadcast to that client-supplied conversation. | Added `canAccessDM()`, verified the message belongs to the supplied conversation id, verified the caller is the sender, and broadcast only to the verified conversation's participants. | 3 new live tests |

Regression tests added in `backend/test/live/phase2.test.js`:

- `SECURITY: an outsider cannot edit or delete another pair DM message`
- `SECURITY: DM edit and delete reject a mismatched conversation ID`
- `DM: simultaneous reactions from two users are both stored`

The last test also confirms both reactions remain in MongoDB and that both
participants receive the reaction event.

## 4. Suspension appeals (clarification)

Product policy decision for this follow-up: only permanent platform bans are
appealable.

- The JWT guard still lets a suspended user reach `/appeals`.
- The appeal service rejects that request because `isPlatformBanned` is false.
- Suspensions are time-limited and expire on their own; staff can lift one early.
- No code behaviour was changed for this point. The guard comment was updated to
  state the policy.

If the product later wants suspended users to appeal, that needs an explicit
decision and a change to `appeal.service.ts`.

## 5. Tests actually executed

Commands run:

```bash
cd backend && npm test
cd backend && LIVE_BASE_URL=http://127.0.0.1:3001 npm run test:live
cd backend && LIVE_BASE_URL=http://127.0.0.1:3001 npm run test:phase2
cd backend && LIVE_BASE_URL=http://127.0.0.1:3001 npm run test:perf
cd frontend && npm test
cd frontend && npx tsc --noEmit
cd backend && npx tsc --noEmit
cd . && npx playwright test
```

The SMTP sink (`backend/test/live/smtp-sink.js`) was running for the OTP tests.
The backend used the QA database `db_user_qa`, not `db_user`.

Results: all commands above passed with the counts in section 1.

## 6. Remaining security gaps

- Accessibility has not been tested.
- Mobile and small-screen layouts have not been tested.
- Email is proven only against the local SMTP sink, not a real provider.
- Redis outage and MongoDB outage behaviour have not been tested.
- Multi-node deployment with the Redis socket adapter has not been tested.
- Suspension appeals are not supported (product policy, see section 4).

## 7. Recommendations

1. Keep the three new regression tests in the Phase 2 live suite.
2. Decide explicitly whether suspended users may appeal; implement only if agreed.
3. Test email with a real SMTP provider in staging and check bounces and spam.
4. Repeat load tests on production-like hardware with more than one backend node.
5. Add accessibility and small-screen tests.
6. Add outage tests for Redis and MongoDB.
7. Clear `socket_rate_limit:*` Redis keys between socket-heavy test runs.

## 8. Files changed in this follow-up

- `backend/src/chat/gateway/chat.gateway-direct-messages.ts`
- `backend/src/auth/jwt-auth.guard.ts`
- `backend/test/live/phase2.test.js`
- `QA_PHASE_2_REPORT.md`
- `QA_PHASE_2_FOLLOWUP_REPORT.md`