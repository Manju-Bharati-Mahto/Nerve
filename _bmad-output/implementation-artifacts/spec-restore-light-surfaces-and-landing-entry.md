---
title: Restore light surfaces and multicolor department motion with landing-first sign-in
type: bugfix
created: 2026-11-30
status: done
baseline_commit: 40d0bff
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-authorized corrections">

## Intent

**Problem:** The user wants the previous white/gray light-mode surfaces back, while retaining saved appearance and dark defaults. The department illustration below Built for your team / Shaped around your work must return to multiple colors and play its cube drop independently of scroll. The old /login URL and logout should open the public landing page, from which users enter /signin.

**Approach:** Restore the light surfaces from before the previous appearance commit while retaining persistent account colors/modes. Isolate a short visibility-triggered drop to the department drawing, using its original per-department palettes. Rename the public sign-in route and links to /signin, route legacy /login links to the landing page, and retain role-aware dashboard routing after sign-in.

## Boundaries & Constraints

**Always:** Preserve existing dark styling, saved preferences, server sessions, account isolation, role/team/creator dashboard routing, form content and business data. Keep all other landing drawings connected to their current scroll frames. Preserve pause, reduced-motion, keyboard controls and rapid department selection. Keep the two pre-existing edits in public/landing/CREDITS.md and src/pages/landing/hope-landing.css untouched.

**Ask First:** Any new authentication mechanism or changes to account access rules.

**Never:** Revert the complete appearance feature, rename the /api/auth/login endpoint, recolor semantic statuses, publish, or push.

## I/O & Edge-Case Matrix

| Scenario | State / Input | Expected Result | Error Handling |
|----------|---------------|-----------------|----------------|
| Light mode | Login or any dashboard shell | Original white cards and original gray canvas return | Mode stays explicitly light after reload |
| Saved custom color | Existing selected account primary | Logos and other accents retain it | Department drawing remains multicolor |
| Department enters view | Motion enabled, stationary viewport | Cubes drop and finish without further scroll | Cancel animation work on unmount |
| Scrolling backward | Drop completed | Cubes stay assembled | No scroll-driven reset |
| Department switch | Click or keyboard select another tab | Show the selected labels and palette; replay drop | No stale outgoing labels |
| Motion paused/reduced | Pause during drop or reduce motion | Freeze current frame / show completed accessible state | No idle animation drift |
| Legacy link | /login, including expired notice query | Replace with landing URL | Preserve relevant expired query for sign-in notice |
| Logout / missing session | Signed-out user | Public landing page | Preserve chosen appearance |
| Sign in | /signin, valid credentials | Existing role/team/creator dashboard | Keep existing API and error handling |
| Active session | Landing or /signin | Landing remains public; deliberate Sign in enters existing dashboard | No redirect loops |

</frozen-after-approval>

## Code Map

- `src/index.css`, `src/pages/branding/theme.ts`, `scripts/gen-dark-css.mjs` — previous light surfaces and palette mixing.
- `public/media-ops/index.html` — standalone light tokens and logout/expiry destinations.
- `src/pages/landing/OperationsScene.tsx`, `Landing.tsx` — department palette/drop isolation and sign-in links.
- `src/App.tsx`, `src/components/AppLayout.tsx`, `src/hooks/useAuth.tsx` — public routes, authenticated guards and dashboard destinations.
- `src/pages/Login.tsx`, reset/verify/legal pages, `public/media-tv/index.html` — canonical sign-in links and session-aware entry.
- `e2e/platform-appearance.pw.ts`, `e2e/landing-motion.pw.ts` — surface, entry and animation regression coverage.

## Tasks & Acceptance

**Execution:**
- [x] Restore previous light surface tokens and remove reference-white utility overrides; regenerate shared appearance assets.
- [x] Restore original department palettes and add a finite time-based cube drop isolated to that scene; remove department scroll progress state.
- [x] Make /signin canonical, /login a landing redirect, and logout/session-expiry destinations landing-first; retain form and dashboard behavior.
- [x] Update browser assertions for original surfaces, saved appearance through landing-first logout, old bookmarks, sign-in and autonomous department drops.
- [x] Run focused unit/browser checks and production build; directly review the diff, document results, and commit only this task.

**Acceptance Criteria:**
- Given light mode, when a dashboard renders, then the original white card and gray canvas values appear while saved primary colors remain.
- Given a custom accent, when the department section appears, then its distinct original colors remain visible and the cubes finish dropping without scrolling.
- Given a completed drop, when scrolling in either direction, then its geometry remains assembled.
- Given a signed-out saved /login link, when opened, then the public landing appears and Sign in navigates to /signin.
- Given successful sign-in, when authentication completes, then the existing authorized dashboard opens with saved preferences.
- Given any other landing drawing, when scrolled or paused, then its current choreography remains unchanged.

## Spec Change Log

## Design Notes

Public landing sections retain their original paper color; only the light-mode application surface changes are reversed. The department drop uses elapsed animation time after first visibility, never document scroll position. Other diagrams remain pure scroll frames. The user clarified the incomplete login request: old bookmarks and logout must lead to landing; sign-in uses /signin. Independent review agents remain unavailable, so perform direct acceptance/edge/diff review and browser checks.

## Verification

- Build the client/server and regenerate appearance runtime/dark CSS.
- Run focused appearance, mobile logout and role-routing unit suites.
- Run landing motion and appearance/entry Playwright suites with API fixtures, covering reduced motion and pause, palette isolation, replay on selection, legacy URLs and successful sign-in.
- Compare dark mappings and unrelated user edits with the starting state.

## Review and Verification Results

Direct acceptance, edge-case and diff review completed; independent review agents were unavailable.

- Original application light tokens and standalone white/gray surfaces restored; the generated dark utility rules remain unchanged.
- Department cube faces use their original palettes even with a custom account accent. The isolated clock stops at completion, cancels on unmount, freezes on pause, and gives reduced motion a completed frame. Other diagrams retain scroll frames.
- Legacy /login replaces history with landing and preserves expired-session query state. Landing remains public for active sessions; deliberate /signin entry retains role/team/creator dashboard routing. Password reset, verification, legal, department and standalone TV links use /signin.
- Shared, Media and TV logout destinations lead to landing. Existing appearance persistence and authentication APIs remain intact.
- Offline shell cache bumped to mo-v6 so installed clients receive restored light palette assets. Deployment route verification includes both legacy and canonical URLs.
- `npm run build`: client/server passed, with the existing tooling/chunk-size advisories.
- Focused Vitest suites: 83 passed, including appearance persistence, mobile logout, offline assets, creator/outreach destinations and role guards.
- 39 unique browser scenarios verified (25 landing, 14 appearance/entry). The first combined run passed 38; one assertion still expected the previous off-white-derived tint. Updated that expectation for the restored white palette and reran the four related native/department scenarios successfully.
- Visually inspected the restored white/gray sign-in page and yellow/blue/pink department illustration.
- `npm run audit:media-ops`: 585 handlers, 423 wired controls, no orphan routes; scripts parse. Deployment route script passes `bash -n`.
- App typecheck still reports exactly four baseline errors in AddEntry, AdminUsers and DesignUserDashboard; no new type errors.
- Pre-existing user edits in landing credits and Hope CSS remain untouched. No live account or business data changed during fixture-based verification.

## Suggested Review Order

- Canonical sign-in and legacy bookmarks enter the requested public flow.
  [App.tsx:133](../../src/App.tsx#L133)

- Existing sessions and successful sign-in retain authorized dashboard destinations.
  [Login.tsx:18](../../src/pages/Login.tsx#L18)

- Unauthenticated guards now return visitors to landing.
  [useAuth.tsx:160](../../src/hooks/useAuth.tsx#L160)

- Restore the previous white cards and gray application canvas.
  [index.css:26](../../src/index.css#L26)

- Restore per-department colors independently of account accents.
  [OperationsScene.tsx:321](../../src/pages/landing/OperationsScene.tsx#L321)

- Run a finite department drop without affecting other scroll frames.
  [OperationsScene.tsx:359](../../src/pages/landing/OperationsScene.tsx#L359)

- Reset drops on selection and preserve expired-session sign-in notices.
  [Landing.tsx:71](../../src/pages/landing/Landing.tsx#L71)

- Test bookmarks, sign-in, logout and unchanged saved appearance.
  [platform-appearance.pw.ts:182](../../e2e/platform-appearance.pw.ts#L182)

- Test multicolor drops, reverse scrolling, pause and reduced motion.
  [landing-motion.pw.ts:156](../../e2e/landing-motion.pw.ts#L156)

- Refresh the installed standalone shell after the palette restoration.
  [sw.js:8](../../public/media-ops/sw.js#L8)
