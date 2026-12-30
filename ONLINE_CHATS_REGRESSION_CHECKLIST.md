# Orbit responsive audit and regression checklist

30 December 2026 · Base revision `1ba85785e67a60778c3c044cd22a2f1ec008b4f0`

The named checklist was absent on this revision. This file records the requested journeys, what was observed locally and the remaining coverage gaps. The existing QA reports and security notes were treated as historical context. This is a functional and interface review, with no changes to production infrastructure.

## Prioritized findings and changes

| Priority | Affected area and evidence | Change and files |
| --- | --- | --- |
| High | At 320 px the General title had 12 px of width. History opened at x = −59 and the room emoji picker at −48. | Responsive room header, one auxiliary panel at a time, larger touch controls and visual viewport insets. See `frontend/pages/room/[id].tsx`, `frontend/pages/_app.tsx` and `frontend/styles/globals.css`. Retest gave 63 px for General, history at 93–307 and the emoji picker at 8–312. |
| High | Room and DM actions depended on hover or scrolled outside the conversation. DM More reactions did not reach its picker. | `ChatWindow.tsx`, `DMFloatingCard.tsx`, `MessagePopover.tsx` and `UserList.tsx` use focusable triggers and viewport-bounded popovers. Phone and tablet DMs have a full-screen conversation, Back and Close. Desktop keeps the floating card. Drafts are scoped by conversation while the card is mounted. |
| High | Back from a mobile search result restored filters but displayed an empty list. | The room page reissues the saved search after joining. The server returns currently authorized results. No message bodies are added to browser storage. `SearchPanel.tsx` bounds the filter controls and keeps desktop split view. |
| High | Mongoose 9 rejected the existing activity aggregation pipeline for new messages. Activity counters could stay at zero despite successful delivery. | `backend/src/user-stats/user-stats.service.ts` opts in for this one update. `backend/test/user-stats.integration.test.js` exercises room and direct messages, replay and processed event counts. No schema, delivery or role changes. Historical records were not backfilled. |
| Medium | Profile submissions could appear successful before acknowledgement. A badge service error hid the rest of the profile. Profile badge management and the overflow shortcut were absent despite the existing API and UI tests. | `pages/profile/[username].tsx` and `UserProfile.tsx` wait for the existing success events and preserve failed edits. `ProfileCard.tsx`, `badges/AchievementsSection.tsx` and `badges/UserBadges.tsx` keep details available, support retry and expose the existing owner controls for up to four earned global badges. The API enforces ownership and eligibility. |
| Medium | Escape stopped working when a dialog removed the focused button. Several controls were unlabeled or difficult to reach in short windows. | `utils/useOverlay.ts`, `SidebarMenu.tsx`, `RoomManager.tsx`, `ReportMessageDialog.tsx`, `ForwardDialog.tsx` and profile dialogs improve focus, dismissal, scroll bounds and naming. `ModerationReportsPanel.tsx` confirms platform scope, account, reason and outcome. Room actions identify the selected room. |
| Medium | Emoji image requests failed in the local browser. Media could overflow. Upload percentages were simulated. | `EmojiPanel.tsx` loads the existing native emoji picker on demand. `ChatImage.tsx` handles broken media. `MessageInput.tsx` and `utils/giphy.ts` add keyboard-accessible choices, a real busy state, attachment retry and composition handling. Message hover styling uses CSS. `TypingIndicator.tsx` and the room page improve status feedback. |
| Medium | Narrow authentication screens and failed invitations lacked consistent spacing and recovery. | `pages/index.tsx` and `pages/invite/[code].tsx` improve form fit, labels, retry, return navigation and cancellation of obsolete invite loads. |
| Test maintenance | The Node 24 frontend test script tried to execute a directory. Some browser locators relied on unrelated rows or hidden panels. Two live tests expected outdated denial text and one tested an ordinary member with a global moderator. | The workspace package scripts enumerate tests, `e2e/multi-user.spec.ts` scopes actions and waits for navigation, and `e2e/responsive.spec.ts` covers touch and keyboard. `backend/test/live/phase2.test.js` checks current denial messages and distinguishes ordinary members from room appeal reviewers. |

Component paths in the table are under `frontend/components` unless qualified. Pages and utilities are under `frontend`.

## Runtime and method

The local checkout used Node 24.24.0, Next 16.5.2, React 19.2.4, Tailwind 4.1.18, TypeScript 5.9.3, Nest 11.2.14, Socket.IO 4.8.3, Mongoose 9.13.6, MongoDB 7.0.24, Redis 7.4.2 and Playwright 1.66.0. No new application dependencies were needed.

Tests used loopback services, isolated QA records and a local SMTP capture server. The reserved QA owner was provisioned locally before running the Playwright seed because normal signup rejects reserved names. The browser ran against the Next production server on port 3000 and the Nest server on 3001. The development server was also used for early layout checks. The browser download could not complete from the Playwright CDN. A temporary Playwright config inherited the repository settings, selected the local Chromium 158 executable, kept a single worker and disabled trace and failure screenshots. No browser binary, test data, environment file, local configuration or capture is included.

## Verification commands and baseline

| Directory | Command | Before | After |
| --- | --- | --- | --- |
| frontend | `npm test` | Node could not run the directory | 41 passed |
| frontend | `node --test test/*.test.js` | 41 passed | 41 passed |
| backend | `npm test` with a local `APPEAL_TEST_MONGO_URI` | 148 passed | 149 passed including both Mongo integration files |
| backend | `npx eslint 'src/**/*.ts'` | 0 errors, 301 warnings | 0 errors, 300 warnings |
| frontend and backend separately | `npx tsc --noEmit` and `npm run build` | Both passed in each workspace | Both passed in each workspace |
| repository | `git diff --cached --check` | — | Passed |

There is no configured frontend lint script. Backend Mongoose duplicate-index and deprecated-option warnings remain. No rules were disabled.

Local service and fixture commands included `node backend/test/live/smtp-sink.js`, `node backend/dist/src/main.js`, `node backend/test/live/seed-playwright.js` and `node frontend/node_modules/next/dist/bin/next start frontend -p 3000 -H 127.0.0.1`. The server and seed ran from the backend working directory using the equivalent relative paths. Local mail capture used the repository's test-only SMTP setting. The QA services were restarted between groups, using separate Redis databases to keep previous suites' activity from consuming the next group's quotas. No application limits were changed.

The following command was used from `backend` for each selected live suite with the server running. It selects functional cases from the live directory. Each iteration ran in its own prepared environment.

```sh
for suite in e2e phase2 appearance; do
node --test --test-force-exit --test-name-pattern='^(AUTH:|SOCKET: anonymous|SOCKET: guest|SOCKET: refreshed|ROOMS:|MESSAGING:|ROLES:|MODERATION:|SESSION: refresh|APPEAL:|DM:|SOCIAL:|OTP:|RELIABILITY:|FORWARD:|MEDIA:|REPORT:|SEARCH:|PROBLEM REPORTS:|SECURITY: DM edit and delete are limited|SECURITY: an outsider cannot read another pair DM history|SECURITY: moderation log records|both DM participants|room permissions|racing DM|nonparticipants)' test/live/$suite.test.js
done
```

| Live file | Baseline on prepared fixtures | Final isolated run |
| --- | --- | --- |
| `e2e.test.js` | 32/32 | 32/32 |
| `phase2.test.js` | 59/62 | 63/63, including a separate global moderator scope check |
| `appearance.test.js` | 2/4 when run after the other suites | 4/4 with an independent quota window |

On a cold fixture database the extra signup requests caused HTTP 429 responses during auth checks. Preparing the fixtures first resolved this. The first post-restart mail run stalled during local SMTP negotiation. The complete suite passed with the SMTP sink configured for local testing as in CI. These runs do not establish external email delivery.

The initial browser run on the untouched revision recorded 18 passes, four failures and six cases that did not run. Mobile search did not reach the target message and later sign-ins returned 429. During the work, tests also caught the empty restored search, lost drawer focus, profile badge controls and badge service failure. Rapid message tests now wait for the existing flood window and assertions target the message actually under test. A single combined run still hit authentication quotas. The following Playwright groups were run separately from the root with prepared fixtures and fresh local servers.

```sh
npm run test:e2e -- -c ../qa/pw.config.ts e2e/multi-user.spec.ts --grep-invert 'room appearance|shared DM appearance|a narrow DM'
npm run test:e2e -- -c ../qa/pw.config.ts --grep 'shared DM appearance|room appearance|registration password'
npm run test:e2e -- -c ../qa/pw.config.ts e2e/profile-achievements.spec.ts
npm run test:e2e -- -c ../qa/pw.config.ts e2e/responsive.spec.ts
npm run test:e2e -- -c ../qa/pw.config.ts -g 'a narrow DM'
```

All 31 distinct browser tests passed on the final production build across the five groups, with 21, 3, 4, 2 and 1 passes respectively. The combined suite did not pass in one invocation. The 99 selected live tests and 190 workspace tests are separate counts.

The paths above document the temporary local runner. With the repository's bundled browser installed, omit `-c ../qa/pw.config.ts`. Badge browser tests use the existing intercepted API responses, including the failure scenario. They verify the component behavior, not live badge service writes. Other specific failure simulations in the existing problem report tests are also distinct from the live service tests.

## Coverage by journey

| Area | Evidence |
| --- | --- |
| Login and accounts | Live signup, email verification and reset through the mail sink, login, logout, refresh and session rotation, password change, cookie restoration in a new browser context, guest form and guest room entry. |
| Rooms | Public and private room creation, join by name or ID, member visibility, leave and retained private membership, edit/delete rules. The supplemental browser check created a private room with a separate owner socket, issued a one-use invite, accepted it at 320 px and reached the room composer. An invalid invite separately exercised retry and return. |
| Chat | Independent signed-in Chromium contexts sent, received, replied, edited, reacted, deleted, forwarded, searched, reconnected and checked order and typing. Live socket tests covered pin/unpin, read state, stored messages, concurrent room and DM reactions, and two tabs. |
| DMs | Real-time delivery between two accounts, history participant rules, edit/delete permissions, concurrent reactions, pin persistence, block/unblock, message privacy settings and shared appearance. An extra long unbroken DM was delivered between touch and desktop contexts. The reaction picker measured x = 8, width = 304 on a 320 px phone. At 320 × 312 the composer ended at y = 304. Escape, Back and dismissal worked. |
| Profile and social | Own profile biography saved and survived a reload. The settings appearance toggle switched to dark mode. Live tests covered friend request, acceptance, listing and removal. Profile reports and complaints appeared in the expected UI. |
| Uploads | A PNG sent through the room composer returned HTTP 201 and rendered in both browser contexts. Live tests covered private report screenshots, typed stickers and reply metadata. The upload UI uses an indeterminate status while awaiting the HTTP request. |
| Moderation | Room promotion, demotion, hierarchy, mute, kick, room ban and unban, platform suspension and restoration, platform ban and appeal approval, moderator logs and complaint withdrawal were checked with separate authenticated actors. The problem report UI used a separate platform administrator context. |
| Backgrounds | Room membership and editing rights, revocation, sharing, reset and late join. Independent DM participants, additional tabs and concurrent updates were checked against persisted revisions. |

## Viewports and routes

Chromium CSS pixel sizes were 320 × 568, 360 × 800, 390 × 844, 430 × 932, 768 × 1024, 1024 × 768, 1366 × 768, 1440 × 900, 1920 × 1080, 568 × 320, 844 × 390 and 1180 × 820. Browser tests also used intermediate sizes including 375 × 700, 390 × 700, 1280 × 800 and 1280 × 900. The desktop contexts used a mouse and keyboard. Touch contexts used mobile Chromium emulation. No private message captures or QA fixtures accompany this report.

The supplemental `node ../qa/recheck.cjs` pass measured document width and visible control bounds after viewport changes. It covered `/` (landing, login, password recovery, signup and guest form), `/invite/[code]` (unavailable invite), `/room/[id]` (General, navigation, Rooms, settings, both themes and the DM list) and `/profile/[username]` (own profile and edit form). The missing-profile state was checked separately. `node ../qa/probe.cjs` measured an active DM at 320, 360, 568, 768, 1024 and 1366 px widths. `node ../qa/extra.cjs` and `node ../qa/media.cjs` exercised the additional invitation, DM and upload journeys. These scripts were temporary instrumentation. The touch, invite recovery and two-user DM regression tests are checked in.

The final matrix showed no positive document-width overflow, out-of-bounds horizontal controls or broken images in the measured states. The room passed a Chromium pinch-scale check at 2× with zero extra document width. This is a spot check, not a complete 200% desktop zoom or text-scaling audit. The 320 × 312 case simulates a short usable viewport and does not operate an actual phone keyboard. Search, moderation and multi-user states were sampled at representative sizes. They were not each exercised at all twelve viewport sizes.

The final matrix produced seven browser resource errors, six 401 responses from anonymous session refresh attempts and the expected 404 for the invalid invite. No page exceptions or non-aborted network failures were observed in that matrix. A separate populated DM check had two external GIPHY image request failures. The fallback was exercised. The app and the controlled PNG upload do not depend on those external images.

## Remaining coverage and manual follow-up

- Check real iOS Safari and Android Chrome keyboard open/close, safe areas, screen-reader announcements, text enlargement and focus behavior. Also check desktop Firefox and Safari. Chromium emulation cannot certify these.
- Use a configured staging account to verify external email delivery, GIPHY discovery and playback, microphone permissions and push delivery. No production integration credentials were used.
- Additional coverage gaps include the full set of avatar and cover formats, large audio/video and document uploads, every notification preference, live featured-badge persistence, follow/unfollow beyond the tested friend workflow, every moderation dialog at every size, and long offline sessions. The floating card has no independent drag or resize workflow in this revision.
- The checks cover selected local functional behavior. They do not certify site security, deployment performance or production readiness. No production database changes, role-policy changes, deployment or merging were performed.
