# Kindergarten Menu (`kabu-menu`) — Agent Guidelines

Open-source mobile H5/PWA for viewing structured weekly kindergarten menus parsed from teacher-published images, with smart `16:00` (`Asia/Shanghai`) day switching, dislike radar, and daily `18:00` Bark / WxPusher push notifications.

## Repository Layout

- `packages/shared`: Pure TypeScript domain schemas (Zod), `Asia/Shanghai` target-date resolution (`resolveTargetView`), and `DislikeRadar` matching. Zero I/O, highest testing seam.
- `apps/server`: Hono + `@hono/node-server` + `node:sqlite` + Vercel AI SDK (`deepseek-flash` primary, `kimi-k3` fallback) + Bark & WxPusher push scheduler.
- `apps/web`: Vite + React + Tailwind CSS + Oxlint mobile-first read-only H5/PWA + lazy-loaded `/admin` console.
- `deploy/`: Ubuntu 24.04 `systemd` + `nginx` + `certbot` configs (`kabu-menu.ethan-snacks.top`), Docker Compose, and `VACUUM INTO` backup scripts.

## Commands

- `pnpm check`: Typecheck and lint across workspaces
- `TZ=America/New_York pnpm test`: Run Vitest suites (pinned to non-China TZ to prove `Asia/Shanghai` independence)
- `pnpm build`: Production build of all packages and apps

## Coding Standards & Module Design

Read and follow `CODING_STANDARDS.md` before writing or reviewing code.

- **Deep modules over god files or shallow splits** (`codebase-design` skill): When a file accumulates unrelated concerns, extract **deep modules** — substantial implementation hidden behind a small interface at a real seam (e.g., an AI vision parser module, a push delivery engine, or a focused route/storage module). Apply the deletion test: only extract a module when it hides real complexity and earns locality; avoid pass-through wrappers or splitting files just to lower line counts.

## Agent skills

### Issue tracker

Issues and specs live as local markdown files in `.scratch/<feature-slug>/`. See `docs/agents/issue-tracker.md`.

### Triage labels

Five canonical triage roles (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`) recorded in each ticket's `Status:` header. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root). See `docs/agents/domain.md`.
