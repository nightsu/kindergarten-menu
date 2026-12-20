# Coding Standards

Enforced during implementation and `code-review` (**Standards** axis).

## 1. Timezone & Determinism
- **Never** rely on host local timezone (`Date#getHours()`, `Date#getDay()`, etc.) for business rules.
- All calendar and cutoff calculations (`16:00` cutoff, `18:00` push schedule, Monday `weekStart` derivation) MUST explicitly anchor to `Asia/Shanghai` (UTC+8) and accept an injected timestamp (`nowMs: number`) so tests run deterministically under any `TZ` (verified with `TZ=America/New_York`).

## 2. Module Boundaries & Type Safety
- `packages/shared` must remain 100% runtime-agnostic TypeScript (zero Node.js or DOM imports).
- `apps/web` must reference server RPC types strictly via `import type { AppType } from '@kabu-menu/server'` — never value-import server modules into client bundles.
- Admin UI (`AdminPage`) must be code-split via `React.lazy` so the public `/` bundle ships zero admin logic.

## 3. Privacy, Open-Source Hygiene & Compliance
- **Zero hardcoded personal/school PII**: Never hardcode real kindergarten names, child names, domain secrets, or ICP/PSB numbers in source code. Load `ICP_NUMBER`, `PSB_NUMBER`, `PSB_CODE` via runtime configuration and render `ComplianceFooter` only when present.
- Keep real menu photos strictly inside git-ignored `fixtures/local/` or `data/`; committed fixtures (`fixtures/demo-menu.json`) must use synthetic data.
- AI vision parser must transcribe source text verbatim: never hallucinate missing characters on truncated text (set `truncated: true` instead).

## 4. Security & Fail-Fast Boot
- Production startup (`NODE_ENV=production`) MUST fail fast if `ADMIN_PASSWORD` (< 10 chars) or `SESSION_SECRET` (< 32 chars) is missing or weak.
- All state-changing `/api/admin/*` cookie-authenticated requests MUST verify `X-Admin-Request: 1` and reject cross-site `Sec-Fetch-Site` values.
- Enforce auth and rate limits **before** parsing multipart bodies or invoking AI/push endpoints.
- Uploaded images must use content-addressed filenames (`<uuid>.<sha256_8>.jpg`), validate magic bytes, and be served with `X-Content-Type-Options: nosniff`.

## 5. Mobile & LEGO × shadcn Design System
- Target modern mobile browsers (**iOS 26+ Safari / WeChat WebView**), built on the **LEGO × shadcn (`@radix-ui/*` primitives + CSS Modules/Tailwind)** design system in `apps/web/src/components/ui/` with unified semantic tokens (`apps/web/src/index.css`), warm cream paper surfaces (`--background`, `--surface`), tactile 3D brick edges (`--brick-*-edge`), and compositor-only motion (`transform` / `opacity`, `< 300ms`, hover gated by `@media (hover: hover) and (pointer: fine)`, and `prefers-reduced-motion` support).
- Do **not** set `user-scalable=no` on the document viewport; scope pinch-zoom handling inside `ImageLightbox`. Keep mobile text inputs at `>= 16px` (`--text-field: 1rem`) so iOS Safari never auto-zooms on focus.
- Render `allergyAlt` (`过敏替代`) with explicit wrapping text labels (never colour alone); keep `note` (`园方标注`) in data/admin review rather than on the public home `MealCard`.
