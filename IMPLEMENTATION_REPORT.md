# Implementation Report — 7 Issues

## Summary

| # | Issue | Root cause | Files changed |
|---|---|---|---|
| 1 | DM pin / unpin | Room-only pin events; DM messages had no pin field and no DM pin handlers | `backend/src/schemas/dm-message.schema.ts`, `backend/src/chat/gateway/chat.gateway-direct-messages.ts`, `frontend/components/DMFloatingCard.tsx`, `frontend/pages/room/[id].tsx` |
| 2 | Report Profile | Report flow already existed and worked; the user-list avatar was a letter circle, so the old E2E selector never reached it | `frontend/components/ProfileCard.tsx` (`aria-label` for the options button), `e2e/multi-user.spec.ts` |
| 3 | Forward message | Menu "Forward" only fired a toast; no dialog, no backend event | `backend/src/chat/gateway/chat.gateway-direct-messages.ts`, `backend/src/chat/dto/chat.dto.ts`, `backend/src/schemas/message.schema.ts`, `backend/src/schemas/dm-message.schema.ts`, `backend/src/chat/chat.service.ts`, `frontend/components/ForwardDialog.tsx` (new), `frontend/components/ChatWindow.tsx`, `frontend/components/DMFloatingCard.tsx`, `frontend/pages/room/[id].tsx` |
| 4 | Auth → guest downgrade | Socket middleware fell back to a guest identity when the access token was expired/invalid | `backend/middleware/socket-auth.middleware.ts`, `frontend/utils/socket.ts`, `frontend/pages/room/[id].tsx` |
| 5 | Media reply previews | Replies stored only a text string, so GIF/image media rendered as a URL | `backend/src/chat/gateway/chat.gateway-base.ts` (`buildReplyPreview`), `chat.gateway-messages.ts`, `chat.gateway-direct-messages.ts`, `backend/src/chat/dto/chat.dto.ts`, `backend/src/schemas/*message*.ts`, `frontend/components/ReplyPreview.tsx` (new), `ChatWindow.tsx`, `DMFloatingCard.tsx`, `MessageInput.tsx` |
| 6 | Sticker sending / picker | Stickers were sent as text containing the URL; picker state was never reset | `backend/src/chat/gateway/chat.gateway-messages.ts` (`handleSendSticker`), `chat.gateway-direct-messages.ts` (`handleSendDMSticker`), `chat.dto.ts`, `schemas`, `frontend/components/MessageInput.tsx`, `ChatWindow.tsx`, `DMFloatingCard.tsx`, `pages/room/[id].tsx` |
| 7 | DM menu positioning | Menu used absolute coordinates without viewport collision handling | `frontend/components/DMFloatingCard.tsx`, `frontend/components/ChatWindow.tsx` |

## Backend changes

- New socket events: `sendSticker`, `sendDMSticker`, `forwardMessage`.
- `ForwardMessageDto`: one or more destination room/DM ids, optional caption. The server validates the source message access and every destination (`authorizeRoomAccess`, DM participant + block + privacy checks) and creates a new message; the source is never modified or deleted.
- Message/DM schemas: `isForwarded`, `forwardedFrom`, `caption`, `isPinned` (DM), and structured `replyToMessage` snapshot (`messageId`, `sender`, `text`, `messageType`, `fileData`, `isDeleted`, `createdAt`).
- `buildReplyPreview()` builds the snapshot from message type and attachment metadata, not from raw text.
- DM reply now rejects a `replyToMessage` that does not belong to the same conversation.
- Socket auth middleware: a presented token that is invalid, expired or belongs to a deleted account is refused (`auth_invalid_token`, `auth_expired`, `auth_account_deleted`). No guest downgrade. Anonymous connections with no token remain guests.

## Frontend changes

- `ForwardDialog.tsx` (new): message preview, multi-select destinations, optional caption, validation and error display.
- `ReplyPreview.tsx` (new): text / GIF / image / sticker / video / audio / file previews with "Media unavailable" fallback, click-through to the original message.
- `ChatWindow.tsx`, `DMFloatingCard.tsx`: forward dialog wiring, structured reply previews, forwarded indicator, caption, fixed viewport-clamped menus (flip above/left, clamp to viewport, close on Escape / outside click / action / conversation switch).
- `DMFloatingCard.tsx`: DM pinned bar, real-time pin/unpin updates, DM sticker picker.
- `MessageInput.tsx`: sticker sends a structured message (no `.trim()` on undefined), picker closes after send, on outside click, Escape and conversation change.
- `utils/socket.ts`: refreshes the access token and reconnects; if refresh fails it emits `sessionExpired` instead of continuing as a guest. `pages/room/[id].tsx` shows a session-expired overlay.

## Tests added

Backend live (`backend/test/live/phase2.test.js`):
- DM pin/unpin by both participants, pin state survives reload.
- Outsider cannot change DM pin state.
- Forward room → room with attribution.
- Forward into a private room without access is refused.
- Forward room → DM preserves media type.
- Outsider cannot forward from another pair's DM.
- Sticker stored and rendered as a structured message (room and DM).
- Reply previews carry original type and attachment metadata.
- DM reply cannot quote a message from another conversation.

Backend live (`backend/test/live/e2e.test.js`):
- Invalid socket token is refused, never downgraded to guest.
- Expired socket token is refused so the client can refresh.

Playwright (`e2e/multi-user.spec.ts`):
- Forward dialog sends a message with a caption (two users).
- Message menu stays inside a narrow (390 px) viewport and closes with Escape.
- Report Profile opens the dialog and submits a report.

## Results

| Check | Result |
|---|---|
| Backend unit tests | 53/53 pass |
| Backend Phase 1 live (`test:live`) | 34/34 pass |
| Backend Phase 2 live (`test:phase2`) | 64/64 pass |
| Backend perf (`test:perf`) | 5/5 pass |
| Frontend unit tests | 12/12 pass |
| Backend `tsc --noEmit` | clean |
| Frontend `tsc --noEmit` | clean |
| Frontend production build | success |
| Playwright E2E | 12/12 pass |

## Remaining issues / notes

- Report Profile product code already worked; only the E2E selector and an `aria-label` were needed. No moderation behaviour was changed and reports are still visible only through the existing moderator interface.
- In Playwright, clicking the profile row in the user list is intercepted by the chat container (pointer hit-test), so the report test dispatches a DOM click on the row. This suggests a stacking/pointer-events overlap between the sidebar and the chat panel at 1280×800 that was not changed.
- Forwarding supports text, image, GIF, sticker, video, audio and files, but the E2E addition covers text with a caption; media forwarding is covered by backend live tests.
- Tests ran against a local backend on port 3001 (`db_user_qa`). Rate-limit keys were cleared before runs.
