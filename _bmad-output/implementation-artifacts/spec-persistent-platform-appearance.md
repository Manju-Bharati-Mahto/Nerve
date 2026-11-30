---
title: Persistent platform appearance with reference light surface
type: feature
created: 2026-11-30
status: done
baseline_commit: 69c13fb
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-authorized appearance requirements">

## Intent

**Problem:** The platform currently defaults to light mode, uses several different whites, and overrides the chosen primary color in public illustrations. Explicit light preferences can disappear because light mode is represented by deleting its storage key. The user wants the supplied off-white throughout light mode and an account's chosen appearance to remain consistent from login through its dashboards.

**Approach:** Retain the shared appearance implementation and account API, make dark the default only when no choice exists, and use #E9E8E1 as the light canvas/card/input surface. Have logos and decorative primary-color animations inherit the selected palette. Preserve the existing dark surfaces, default public illustration colors, functional navigation, content, and scroll choreography.

## Boundaries & Constraints

**Always:** Keep explicit light, dark, and system preferences; preserve per-user isolation, reload and sign-in persistence; share tokens across departments; retain semantic status colors, text contrast, and readable logo wordmarks. Keep the provider order, session authentication, backend data structures and routes. Preserve the unrelated edits in public/landing/CREDITS.md and src/pages/landing/hope-landing.css.

**Ask First:** Changes to authentication architecture, stored business data, or dashboard workflows.

**Never:** Introduce another theme provider, replace the existing account preference API, recolor meaningful statuses, or alter animation geometry/timing as part of this appearance change. Do not publish or push.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|---|---|---|---|
| Fresh browser | No mode or primary preference | Current dark palette and existing default accents | Storage failure still renders dark |
| Explicit light | Saved light mode | #E9E8E1 surfaces on login, forms, shared shells and dashboard cards | Retain the choice in memory when storage is unavailable |
| Custom appearance | Account has primary and mode | Logo, primary controls and decorative animations use the selected family across routes | Invalid stored values normalize safely |
| Account switches | Two users have different saved appearances | Restore the correct user's own preferences | No preference writes may leak across accounts |
| Refresh or reload | Preference changed recently | Latest deliberate selection remains visible | Failed remote saves retain a local pending preference for retry |
| System preference | User explicitly selects system | Follow OS changes while preserving primary | OS changes must not override explicit light/dark |

</frozen-after-approval>

## Code Map

- `src/pages/branding/theme.ts` — shared mode/palette derivation, browser and per-user persistence.
- `src/hooks/useAuth.tsx` — account appearance load/save integration.
- `index.html`, `src/App.tsx` — appearance before paint and application startup.
- `src/index.css`, `scripts/gen-dark-css.mjs`, `src/dark.css` — semantic surfaces and fixed utility color coverage across departments.
- `src/components/BrandLogo.tsx` — existing SVG logo token inheritance.
- `public/media-ops/appearance-bridge.js`, `appearance-core.js`, `index.html` — standalone Media/SMC/Creator appearance integration.
- `scripts/gen-appearance.mjs`, `public/media-ops/sw.js`, `scripts/stamp-media-ops-build.mjs` — shared runtime generation, offline assets and build freshness.
- `src/pages/landing/operations-landing.css`, `OperationsScene.tsx` — locally fixed primary accents.

## Tasks & Acceptance

**Execution:**
- [x] `theme.ts`, `index.html` — make missing mode dark; explicitly persist light; normalize valid account choices; preserve unsaved local preferences and serialize account saves.
- [x] `useAuth.tsx` — prevent profile refresh from resetting appearance and keep saves scoped to the current account.
- [x] `src/index.css`, `scripts/gen-dark-css.mjs` — apply the reference neutral surface through semantic tokens and generated light utility mappings without changing dark mappings.
- [x] `public/media-ops/index.html`, appearance bridge and generated runtime — share mode, palette and account saves; retain preferences through logout and layout changes.
- [x] `operations-landing.css`, `OperationsScene.tsx`, shared animation styles — inherit a selected accent family while keeping current default visuals and scroll motion intact.
- [x] Add focused preference regression tests and browser checks for login, account persistence, shared shells, logos and decorative animation colors.
- [x] Run focused tests, landing regression checks and build; inspect the final diff; record evidence and make a local commit containing only this task.

**Acceptance Criteria:**
- Given no preference, when any public or dashboard route loads, then the root starts dark before first paint.
- Given explicit light mode, when login or a department dashboard renders, then its neutral surfaces use #E9E8E1 and its controls remain readable.
- Given a selected primary, when navigating or returning through login, then the logo and decorative primary animations retain that palette until changed.
- Given the existing landing page, when scrolling forward or backward, then the connected frame progression and geometry remain unchanged.

## Spec Change Log

## Design Notes

Use neutral overrides in the existing utility generator rather than rewriting thousands of literal classes. Preserve tinted status backgrounds and the fixed white used for contrast on primary-colored controls. Public landing sections intentionally mix light and dark; preserve that composition while making their selected primary accents inherit correctly. Independent review agents were unavailable in preceding work because workspace agent credits were exhausted; perform direct code review and browser verification without claiming independent review.

## Verification

- Focused Vitest appearance tests cover defaults, explicit light, account isolation, failed persistence, reload and readable palettes.
- Playwright browser checks cover representative public/authenticated surfaces, actual logo fills and illustration colors, and saved choice restoration.
- Existing landing-motion suite preserves scroll behavior.
- `npm run build` must pass. Compare app typecheck failures with the four known pre-existing errors rather than changing unrelated application code.

## Review Findings

Direct review covered acceptance, edge cases and the full diff; no independent review agents were available.

- Fixed: selecting light deleted its preference; explicit light is now stored and missing values default dark.
- Fixed: stale profile responses could reset appearance; profile refresh now preserves the active selection.
- Fixed: concurrent saves could complete out of order; full snapshots are serialized and failed saves remain pending for retry.
- Fixed: account restoration applied palette tokens twice, overwriting the standalone shell's hex adaptation; apply once and notify consumers afterward.
- Fixed: brightness alone classified tinted statuses as neutral white; an explicit neutral allowlist preserves semantic colors.
- Fixed: a readonly account field used an important fixed background; it now consumes the shared canvas token.
- Confirmed: generated dark utility rules are byte-for-byte unchanged; default public cube/glow colors use their original fallbacks.
- Fixed: a storage-read failure cannot prevent authenticated cache cleanup during logout.
- Confirmed: standalone logout preserves only layout and appearance preferences while clearing authenticated business caches.
- Fixed: explicitly choosing the currently resolved native mode now exits system mode and pins the user's choice.
- Existing limitation: app typecheck still reports four baseline errors in AddEntry, AdminUsers and DesignUserDashboard; the production client/server build passes.

## Verification Results

- `npm run build`: client and server passed; existing bundle-size/tooling advisories remain.
- Focused Vitest suites: 65 passed (appearance, logout persistence, mobile layout, phone scope and offline assets).
- Browser checks: 24 existing landing scroll regressions and 10 appearance scenarios passed with intercepted API fixtures; no live business data was changed.
- Browser coverage: login, reset/verify email, shared Super Admin shell, Branding categories/account, Design categories, Content dashboard, Outreach dashboard and the standalone Media/SMC/Creator shell. Verified reload, account save payloads, logout, mode changes, custom logo/cube colors, native layout changes and semantic status colors.
- Visually inspected login, dashboard and standalone-shell light renders using the reference off-white.
- `npm run audit:media-ops`: all inline scripts parse, 585 action handlers, 423 wired controls, no orphan routes.
- App typecheck: exactly four existing baseline errors; no new type errors.
- Dark utility mappings remain unchanged; unrelated landing credits and Hope CSS edits were preserved.

## Suggested Review Order

- Start with explicit preferences and the dark fallback.
  [theme.ts:39](../../src/pages/branding/theme.ts#L39)

- Serialize account saves and retry pending choices without cross-account writes.
  [theme.ts:324](../../src/pages/branding/theme.ts#L324)

- Refresh profile data while preserving the active appearance.
  [useAuth.tsx:44](../../src/hooks/useAuth.tsx#L44)

- Use the reference white for semantic application surfaces.
  [index.css:26](../../src/index.css#L26)

- Remap neutral utility backgrounds while preserving statuses and dark colors.
  [gen-dark-css.mjs:162](../../scripts/gen-dark-css.mjs#L162)

- Adapt the shared palette for the standalone dashboard.
  [appearance-bridge.js:1](../../public/media-ops/appearance-bridge.js#L1)

- Retain appearance while clearing authenticated caches on logout.
  [index.html:28340](../../public/media-ops/index.html#L28340)

- Color scroll drawings through inherited tokens while preserving frames.
  [OperationsScene.tsx:17](../../src/pages/landing/OperationsScene.tsx#L17)

- Check account persistence, failures, serialization and system-mode edge cases.
  [theme.test.ts:1](../../src/pages/branding/theme.test.ts#L1)

- Verify actual browser surfaces, logo fills, animations and account transitions.
  [platform-appearance.pw.ts:1](../../e2e/platform-appearance.pw.ts#L1)

- Generate one preference runtime for both application shells.
  [gen-appearance.mjs:1](../../scripts/gen-appearance.mjs#L1)
