# Kabu Menu (`kindergarten-menu`) Specification

**Status:** ready-for-agent

## Problem Statement

Kindergarten teachers publish the weekly meal plan as a single dense image in a chat group each week. Reading that image on a phone is inconvenient for parents and grandparents:
- Viewers have to zoom and pan a multi-column grid every day to find the right weekday and meal period.
- After school ends around `16:00`, parents and grandparents actually want to see **tomorrow's** menu (while still being able to quickly glance back at **today's** meals so home dinner does not duplicate kindergarten lunch/dinner), and on Friday evening or weekends they want to see **next Monday's** menu.
- Bracketed notes in the source image mix true allergy substitute dishes with school health/efficacy annotations (sometimes truncated in layout), and disliked ingredients such as pineapple (`菠萝` / `凤梨`) are easy to miss without an explicit alert.
- Family members (especially elderly relatives) need a zero-friction mobile H5/PWA experience and proactive evening (`18:00`) notifications on iPhone (`Bark`) and WeChat (`WxPusher`), while the administrator needs strict write isolation so external visitors or bots cannot tamper with menus or drain AI vision quota.

## Solution

Build an open-source, lightweight mobile H5/PWA and single-process backend (`kabu-menu`) hosted on a Mainland China Tencent Cloud Lighthouse server (`https://kabu-menu.ethan-snacks.top`):
- **Strictly Read-Only Family View (`/`)**: Displays a warm, legible mobile view aligned with the `ethan-snacks` paper aesthetic. Automatically resolves the default `MenuDay` in `Asia/Shanghai` time (`< 16:00` today, `>= 16:00` tomorrow with a one-tap toggle back to today, weekend/holiday fallback chain), highlights `DislikeRadar` keyword matches (e.g., `菠萝`, `凤梨`), distinguishes `过敏替代` from `园方标注` with text badges, provides a pinch-zoom lightbox for the original menu photo, and conditionally renders MIIT ICP / PSB filing links when configured.
- **Optional Zero-Friction `FamilyPass` Gate**: When configured with a passcode, family members click a `?k=` share link once in the family chat to receive a 365-day signed `HttpOnly` cookie and clean URL redirect, blocking crawlers and strangers without ever asking grandparents to type a password.
- **Isolated Admin Console (`/admin`) & AI Vision Pipeline**: Lazy-loaded admin interface protected by constant-time password verification, revocable HMAC-signed cookies, CSRF headers, and dual-layer rate limiting (plus an optional draft-only token for iOS Shortcuts). Uploaded menu images are EXIF-normalized client-side, parsed via Vercel AI SDK (`deepseek-flash` primary, `kimi-k3` fallback) in `json_object` mode into a persisted `MenuDraft`, reviewed/edited for truncation or anomalies, and published as a `MenuWeek` with automatic `MenuRevision` history and one-click rollback.
- **Dual-Channel `18:00` Push Engine (`Bark` + `WxPusher`)**: Built-in scheduler aligned to `Asia/Shanghai` sends tomorrow's `MenuDay` preview (with `DislikeRadar` warnings and today's eaten summary) at a configurable evening time (default `18:00`) to configured `Bark` iOS devices and `WxPusher` WeChat topics, silently skipping holidays/weekends without tomorrow data and deduplicating via `PushDeliveryLog`, plus an optional Sunday `20:00` admin-only Bark reminder when next week's menu has not been uploaded yet.

## User Stories

1. As a parent opening the H5 before `16:00` on a weekday (`Asia/Shanghai`), I want to immediately see today's `MenuDay` with the current/upcoming `MealSlot` subtly indicated, so that I know what my daughter is eating at kindergarten today.
2. As a parent or grandparent opening the H5 at or after `16:00` Monday through Thursday, I want the view to default to tomorrow's `MenuDay` with a clear status banner, so that I can prepare for tomorrow after school pick-up.
3. As a parent or grandparent cooking dinner after `16:00`, I want a prominent one-tap "view what she ate today" toggle when tomorrow's `MenuDay` is shown by default, so that I avoid cooking the exact same dishes at home.
4. As a family member opening the H5 on Friday after `16:00`, Saturday, or Sunday when next week's `MenuWeek` is already published, I want it to default to next Monday's `MenuDay`, so that I can preview the upcoming week's meals.
5. As a family member opening the H5 on a weekend or holiday eve when the target date has no published `MenuDay` yet, I want the app to gracefully fall back to the next published `MenuDay`, or the most recent published `MenuDay` of the current/latest `MenuWeek` with an honest status explanation, so that I never hit a blank screen.
6. As a family member whose phone clock is slightly skewed or who reopens the page from WeChat floating window / background cache, I want `TargetResolution` to calibrate against server time and refresh on page visibility changes, so that day rollovers are always accurate.
7. As a family member sharing a specific day in WeChat, I want the selected `week` and `day` reflected in URL query parameters, so that recipients land directly on the day I am discussing.
8. As a parent of a child who dislikes pineapple, I want `DislikeRadar` to scan every dish's `name` and `allergyAlt` (while ignoring `note` efficacy text) against configured keywords (`菠萝`, `凤梨`) and show an unmistakable warning badge naming the matched keyword, so that we can prepare ahead.
9. As a grandparent with presbyopia or color-vision deficiency, I want large typography, unrestricted page zoom, and explicit text badges (`过敏替代` vs `园方标注`) rather than red/black color coding alone, so that every meal card is effortless to read on older iPhones and Android WeChat WebViews.
10. As a skeptical family member, I want a "View Original Menu Image" button that opens a pinch-zoomable lightbox of the teacher's original image, so that I can double-check any dish against the source photo.
11. As a family member, I want to add the H5 to my mobile home screen with a standalone app icon and title, so that opening the menu feels like a native app.
12. As a site owner on a Mainland China ICP-registered domain, I want the public footer to render the MIIT ICP link and PSB public-security filing icon/link whenever configured via environment settings (and stay hidden when unconfigured), so that the site complies with mainland regulations while remaining clean for open-source users elsewhere.
13. As a privacy-conscious parent, I want zero admin links or buttons on the public UI, optional school-name hiding by default, `noindex` headers/`robots.txt`, and an optional `FamilyPass` (`?k=` link that plants a 365-day signed cookie and strips the query param), so that strangers cannot browse our kindergarten photos while family members never type a password.
14. As an administrator, I want to log into `/admin` once on my phone and stay authenticated via a sliding 30-day HMAC-signed cookie bound to the active password/session version, protected by constant-time comparison, CSRF header checks, and per-IP + global brute-force rate limits, so that maintenance is effortless and secure.
15. As an administrator uploading a weekly menu photo from my phone, I want the browser to honor EXIF orientation and resize the image to a crisp JPEG (`<= 2048px`) before upload, and pre-select the logical target `MenuWeek` (current week Mon–Thu, next week Fri–Sun), so that uploads are fast and anchored to the right calendar week.
16. As an administrator running AI parsing, I want the server to call the configured primary OpenAI-compatible vision model (`deepseek-flash`) in `json_object` mode with automatic Zod validation retry and fallback to the secondary model (`kimi-k3`), saving the output and content-addressed image as a persisted `MenuDraft`, so that transient model quirks or page reloads never lose my upload or spend double quota.
17. As an administrator reviewing a `MenuDraft` before publishing, I want visual warnings when the OCR header date disagrees with the selected `MenuWeek`, when source text was flagged `truncated: true` (without AI hallucinating missing medical words), or when identical dishes appear across slots, along with full inline editing for 1–7 elastic days (handling holiday short weeks and Saturday/Sunday make-up workdays) and nullable `MealSlot`s, so that published data is 100% accurate.
18. As an administrator using an iOS Shortcut from WeChat, I want a dedicated draft-only bearer token that can upload and parse an image into `MenuDraft`s without permission to publish directly, so that I can send photos from WeChat in two taps while keeping human review mandatory before family visibility.
19. As an administrator updating an already-published `MenuWeek`, I want the previous payload saved as a `MenuRevision` with one-click rollback in `/admin`, so that any accidental edit can be undone immediately.
20. As an administrator, I want to configure site title, school-name visibility, `cutoffHour` (default `16`), `DislikeRadar` keywords, and `PushChannel` settings directly in `/admin`, so that routine adjustments require no SSH or redeploy.
21. As iPhone-using parents, my wife and I want `Bark` push notifications at a configurable evening time (default `18:00` `Asia/Shanghai`) showing tomorrow's meals, any `DislikeRadar` warning in the title, and a brief summary of today's kindergarten lunch/dinner, tapping straight into tomorrow's view.
22. As grandparents using WeChat, we want to scan a `WxPusher` topic QR code once (with zero personal Official Account registration by the admin) and receive formatted WeChat menu cards at `18:00` whenever tomorrow has a published `MenuDay`, silently skipping Fridays, Saturdays, and holidays when tomorrow has no classes.
23. As an administrator, I want an optional Sunday `20:00` reminder sent only to my admin `Bark` channel if next week's `MenuWeek` is still missing, plus a "Send Test Push" button and an "Immediately push tomorrow's menu on publish" checkbox for late Sunday uploads, backed by `PushDeliveryLog` deduplication so restarts never double-send.
24. As an open-source maintainer deploying to Ubuntu 24.04 on Tencent Cloud Lighthouse, I want turnkey `systemd` + `nginx` + `certbot` configs, Docker Compose + SSH offline image-push scripts, zero-dependency `VACUUM INTO` SQLite backup scripts, synthetic demo fixtures, and a CLI vision smoke check, so that deployment takes minutes, uses ~40MB RAM, and leaks zero personal data.

## Implementation Decisions

- **Monorepo Topology**: Three workspace packages managed with `pnpm` and unified `Vite+` tooling:
  - Shared pure TypeScript domain package (zero Node/DOM imports) exporting Zod schemas, `Asia/Shanghai` `TargetResolution`, calendar/Monday helpers, and `DislikeRadar`.
  - Single-process Hono Node server serving RPC APIs, content-addressed images, static SPA assets, SQLite persistence (`node:sqlite` in WAL mode with `PRAGMA user_version` migrations), AI vision parsing, and the minute-tick push scheduler.
  - Mobile-first React + Tailwind CSS SPA with `React.lazy` code-splitting so the public bundle excludes all admin code, and CSS compiled down from modern color spaces (`oklch`) for legacy iOS Safari / WeChat WebView compatibility.
- **Elastic `MenuWeek` & `DishItem` Domain Model**:
  - `MenuWeek` is keyed by `weekStart` (`YYYY-MM-DD`, strictly a Monday in `Asia/Shanghai`). `days` holds 1 to 7 `MenuDay` items (`weekday` `1..7`) to support holiday short weeks and 6-day make-up weeks; each `MealSlot` (`breakfast`, `morning_snack`, `lunch`, `afternoon_snack`, `dinner`) maps to an array of up to 12 `DishItem`s or `null` (when a meal is not served).
  - `DishItem` separates `name` (1–40 chars, no parentheticals), `allergyAlt` (nullable substitute dish noun phrase), `note` (nullable school health/efficacy phrase), and `truncated` (boolean flag when source text is cut off, never auto-completed by AI).
  - `weekStart` is anchored by the admin's week selector (validated server-side as a real calendar Monday with valid, ordered `MenuDay` dates within `[weekStart, weekStart + 6]`); AI-extracted `headerDateText` is used strictly for mismatch warnings in the review UI.
- **Data-Driven `TargetResolution`**:
  - Pure function accepting `(nowMs, cutoffHour, publishedDates)` anchored to `Asia/Shanghai` via `Intl.DateTimeFormat` / UTC+8 arithmetic.
  - Mon–Thu `< cutoffHour` targets today; Mon–Thu `>= cutoffHour` targets tomorrow (`canPeekToday: true`); Fri `>= cutoffHour`, Sat, and Sun target next Monday.
  - When the logical target date is absent from `publishedDates` (e.g., holiday or unuploaded next week), resolution falls back through: (1) next future published date, (2) latest published date in the current week, (3) latest published date overall, returning structured reason codes so the UI renders clear contextual banners.
- **AI Vision Parsing Contract**:
  - Uses Vercel AI SDK (`generateText` + `@ai-sdk/openai-compatible`) configured via env for primary (`deepseek-flash`) and optional fallback (`kimi-k3`).
  - Uses `response_format: { type: 'json_object' }` with explicit JSON schema instructions in the prompt and `maxOutputTokens: 8192` to avoid truncation or unsupported `json_schema` 400 errors on Chinese OpenAI-compatible endpoints.
  - Validates output with `JSON.parse` + Zod; on empty/whitespace content or schema error, retries once with validation feedback or falls back to the secondary provider, and enforces a configurable daily parse quota (default 20/day).
- **Drafts, Content-Addressed Media, and Revisions**:
  - Parsing persists a `MenuDraft` row and writes `<uuid>.<sha256_8>.jpg` into a drafts folder (7-day TTL cleanup). Publishing atomically promotes the image into uploads and upserts `weekly_menus`.
  - Overwriting an existing `MenuWeek` snapshots the prior JSON and image filename into `menu_revisions` for one-click rollback.
  - Image serving validates filenames against a strict allowlist regex, strips/ignores path traversal, sets `X-Content-Type-Options: nosniff` and sandbox CSP, and serves published images with `immutable` caching while keeping HTML and public bootstrap JSON `no-cache`.
- **Layered Security & Optional `FamilyPass`**:
  - Production boot fails fast if `ADMIN_PASSWORD` (< 10 chars) or `SESSION_SECRET` (< 32 chars) is missing/weak.
  - Admin cookie HMAC key incorporates `SESSION_SECRET`, password digest, and `session_version` so password rotation revokes all active sessions immediately. State-changing cookie requests require `X-Admin-Request: 1` and same-origin `Sec-Fetch-Site`.
  - `SHORTCUT_DRAFT_TOKEN` (optional) grants bearer access exclusively to the draft-creation parse endpoint, never publish/settings/rollback.
  - Optional `FAMILY_PASSCODE`: if set, public API and image routes require a valid signed `FamilyPass` cookie; `GET /?k=<passcode>` verifies in constant time, sets the 365-day `HttpOnly` cookie, and 302-redirects to clean `/`.
- **Dual-Channel Push Engine (`Bark` + `WxPusher` Only)**:
  - Supports only `Bark` (array of device keys/server URLs for iPhone lock-screen push with URL deep-link and pineapple title prefix) and `WxPusher` (`appToken` + `topicIds` POSTing rich HTML/Markdown summary cards with click-through URL).
  - Scheduler checks `Asia/Shanghai` `HH:mm` against configured daily push time (default `18:00`): if `tomorrow` exists in published `MenuDay`s and `(tomorrowDate, channel, 'daily_preview')` is not in `PushDeliveryLog`, sends tomorrow's menu + `DislikeRadar` alert + today's eaten lunch/dinner summary (if today also had a menu) and logs delivery.
  - Optional Sunday `20:00` check: if next Monday's `MenuWeek` is unpublished, sends a reminder to admin `Bark` keys only, logged under `(nextMondayDate, 'bark', 'missing_upload_reminder')`.

## Testing Decisions

- **Philosophy**: Test observable external behavior at the highest practical module boundaries with minimal mocking; never test internal private helpers, SQL queries in isolation, or UI implementation details. All tests must pass when executed under `TZ=America/New_York` to prove `Asia/Shanghai` independence.
- **Seam 1 — Pure Shared Domain Boundary (`@kabu-menu/shared`)**:
  - Direct unit tests on `resolveTargetView`, `matchDislikes`, calendar Monday derivation, and `WeeklyMenuSchema` validation.
  - Covers exact `15:59:59.999` vs `16:00:00.000` transitions, Friday post-cutoff, weekend transitions, year-end rollover (`2026-12-31` → `2027-01-01`), holiday gaps (e.g., Thursday `16:00` when Friday is New Year's Day), 3-day/6-day elastic weeks, and `DislikeRadar` matching `name`/`allergyAlt` while ignoring `note`.
- **Seam 2 — HTTP Application Boundary (`@kabu-menu/server` via `app.request()`)**:
  - Integration tests exercising the full Hono application instance backed by isolated temporary SQLite databases and temp media directories, injecting lightweight fake ports only at external network edges (`VisionParserPort` for DeepSeek/Kimi HTTP calls, `PushSenderPort` for Bark/WxPusher HTTP calls, and `ClockPort`).
  - Covers public bootstrap & week retrieval, `FamilyPass` `?k=` exchange and gating, admin login constant-time auth + brute-force lockout + CSRF enforcement + password-rotation cookie revocation, `SHORTCUT_DRAFT_TOKEN` scope isolation, draft creation → edit → publish → revision rollback lifecycle, AI malformed-JSON retry/fallback + daily quota cap, and `18:00` / Sunday `20:00` push scheduling with `PushDeliveryLog` idempotency.
- **End-to-End Type & Smoke Verification**:
  - Workspace-wide TypeScript & Hono RPC typechecking (`pnpm check`), production bundle verification (`pnpm build` asserting admin chunk separation), and a standalone CLI smoke script (`ai:check`) to test live DeepSeek/Kimi credentials against a local sample image outside automated CI.

## Out of Scope

- Native WeChat Mini Program client (the architecture keeps `@kabu-menu/shared` reusable, but only H5/PWA is built in this spec).
- Multi-tenant / multi-kindergarten SaaS user accounts, public registration, or comment/like social features.
- Browser Web Push API, PushPlus, or enterprise IM webhooks (intentionally scoped to `Bark` + `WxPusher` only).
- Server-side native C++ image processing dependencies like `sharp` (client-side Canvas handles EXIF-aware JPEG normalization; server validates magic bytes and stores content-addressed JPEGs/PNGs/WebPs).

## Further Notes

- Visual design and compliance footer follow the sibling `ethan-snacks` site (`#fafaf6` warm paper background, `#222823` text, `#ae4613` / `#ff842e` accents, conditional MIIT ICP + PSB filing footer).
- Deployment artifacts target Ubuntu 24.04 LTS on Tencent Cloud Lighthouse (`https://kabu-menu.ethan-snacks.top`) with both native `systemd` + `nginx` + `certbot` templates (matching `kabu-forest-picnic`) and Docker Compose + `VACUUM INTO` hot-backup scripts for open-source users.
