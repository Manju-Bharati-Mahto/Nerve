---
title: Remove the landing page manual motion toggle
type: refactor
created: 2026-11-30
status: done
baseline_commit: c1be282
context:
  - ../project-context.md
---

## Intent

Remove the Motion on/off feature from the landing page. Normal animations remain active and retain their existing scroll choreography and independent multicolor department drop. Continue respecting the operating system's reduced-motion setting.

## Boundaries

Preserve content, routes, saved account appearance and authentication. Do not touch the pre-existing edits in public/landing/CREDITS.md or src/pages/landing/hope-landing.css. Remove the manual button and unused pause state/props/styles instead of hiding it. Do not push or publish.

## Tasks & Acceptance

- [x] `src/pages/landing/Landing.tsx` — remove the header control, icon imports, pause state and unused pause propagation.
- [x] `src/pages/landing/ConnectedOperations.tsx`, `OperationsScene.tsx` — remove manual-pause branches while retaining reduced-motion handling.
- [x] `src/pages/landing/operations-landing.css` — remove unused control styles and use the reduced-motion class for accessibility styles.
- [x] `e2e/landing-motion.pw.ts` — verify the absence of controls on desktop/mobile, continuous scroll response, autonomous department motion and system reduced motion.
- [x] Build, inspect the diff, run landing regression checks, document verification and commit only this task.

Acceptance: Given a desktop or mobile landing page, when it loads, then no Motion on/off or pause/play control appears and Sign in remains available. Given normal motion preferences, scroll animations and the timed department drop continue. Given system reduced motion, completed accessible drawings and reduced decoration remain available without a manual button.

## Verification

Production client/server build and the landing-motion browser suite. Direct diff/acceptance review because independent review agents remain unavailable. No live API writes or business data changes.

## Verification Results

- Production client/server build passed; existing tooling and bundle-size advisories remain.
- All 26 landing browser checks passed, including desktop/mobile control removal, sign-in access, continuous reversible scroll frames, the multicolor timed department drop and OS reduced-motion behavior.
- Direct acceptance/diff review confirmed no remaining manual-pause state, props or control styles in the active landing components. The only pause styling now applies to the system reduced-motion class.
- Routes, saved appearance, content and both unrelated user-edited landing files remain unchanged. No live API writes were made.

## Suggested Review Order

- Remove the control and state from the public page.
  [Landing.tsx:85](../../src/pages/landing/Landing.tsx#L85)

- Keep workflow frames responsive to scroll and system preferences.
  [ConnectedOperations.tsx:30](../../src/pages/landing/ConnectedOperations.tsx#L30)

- Preserve the timed multicolor drop without manual pause branches.
  [OperationsScene.tsx:359](../../src/pages/landing/OperationsScene.tsx#L359)

- Apply stopped decoration only for reduced-motion accessibility.
  [operations-landing.css:218](../../src/pages/landing/operations-landing.css#L218)

- Verify removal and retained animation behavior across viewport sizes.
  [landing-motion.pw.ts:132](../../e2e/landing-motion.pw.ts#L132)
