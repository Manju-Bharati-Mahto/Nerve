---
title: Keep the opening Nerve animation visible and synchronized with scroll
type: bugfix
created: 2026-11-30
status: done
baseline_commit: caa863f
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-requested opening animation fix">

## Intent

**Problem:** The opening drawing is scroll-driven, but the entire hero scrolls away during its short progress range. On mobile, the copy scrolls before the drawing, so the hero-wide progress can advance before the drawing is visible. The user cannot see a complete opening sequence synchronized with their first scroll.

**Approach:** Give the opening a visible scroll stage. On sufficiently large desktop viewports, pin the title, drawing and capabilities together until the animation completes. On mobile and short screens, retain natural copy flow and pin the drawing in its own track. Derive progress from the actual pin travel rather than a fraction of the full hero's height.

## Boundaries & Constraints

**Always:** Preserve Nerve content, proportions, black canvas, links, navigation and motion controls. Retain the current globe/wireframe/cube/layer choreography and all later operations/INS behavior. Every frame must hold while idle and reverse at the same scroll position. Honor reduced motion with a static complete drawing and no forced scroll journey. Preserve user edits in CREDITS.md and hope-landing.css.

**Ask First:** Backend, data, authentication, dependencies, new product claims, publication or remote changes.

**Never:** Reintroduce timed motion, timers or an autonomous animation loop. Animate before the mobile drawing enters its pin position. Hide copy or controls to force an oversized pinned desktop layout into a short viewport. Change the accepted operations sequence merely to fix the opening.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Desktop opening | Scroll from first frame to last | Copy and complete drawing remain below navigation throughout | Clamp progress to measured pin range |
| Mobile/short opening | Scroll through copy into drawing | Copy flows naturally; drawing starts its animation once pinned | Use drawing track as progress source |
| Idle | Stop at intermediate frame | Same drawing remains still | No timer or self-scheduling loop |
| Reverse | Return to earlier physical offset | Restore identical frame and stage position | Read current geometry |
| Pause | Disable motion and scroll | Keep current pose; resume matches current scroll | Reuse existing pause controller |
| Reduced motion | System preference | Complete static drawing and natural page height | Disable added pin travel |
| Resize | Cross desktop/mobile thresholds | Recalculate against the current stage without forced scrolling | CSS-selected pin mode |

</frozen-after-approval>

## Code Map

- `src/pages/landing/Landing.tsx` — opening markup, layout-aware scroll measurement and frame progress.
- `src/pages/landing/operations-landing.css` — opening grid, artwork heights and responsive framing.
- `src/pages/landing/OperationsScene.tsx` — existing pure progress renderer; preserve its geometry.
- `e2e/landing-motion.pw.ts` — opening frame assertions and later-page regressions.

## Tasks & Acceptance

**Execution:**
- [x] `src/pages/landing/Landing.tsx` — wrap hero contents in a pin stage and artwork in its own track; measure the active pin range under the actual header height; preserve pause/reduced-motion behavior.
- [x] `src/pages/landing/operations-landing.css` — pin the full hero on large desktop screens, use an artwork-only track elsewhere, compact short-screen framing and disable added travel for reduced motion.
- [x] `e2e/landing-motion.pw.ts` — verify the complete drawing stays visible across all opening phases on desktop/mobile, starts only at the mobile pin position, remains idle, reverses exactly and respects pause/static reduced motion.
- [x] Run production build, scoped lint and landing browser suite; inspect actual bounds/screenshots across desktop, tablet, mobile and short landscape sizes.

**Acceptance Criteria:**
- Given a large desktop viewport, when scrolling the opening through globe, wireframe, orbit, gather and layer phases, then the title and full drawing remain visible below the header until completion.
- Given a mobile or short viewport, when scrolling past the opening copy, then the drawing remains at its initial frame until its own scroll track reaches the header, and remains visible while all phases advance.
- Given an intermediate opening frame, when stopping or returning to the same offset, then the SVG remains unchanged or restores exactly.
- Given paused motion, when scrolling the opening track, then the pose stays fixed; resuming updates to the current scroll position.
- Given reduced motion, when opening the page, then the complete static artwork is shown without the additional pinned scroll distance.
- Given later-page controls and workflows, when navigating after the opening, then existing routes, deep links, department access, solid INS geometry and scroll synchronization still work.

## Design Notes

Use native sticky positioning inside a bounded section. The current header height becomes a scoped hero CSS variable. Determine the active desktop/fallback mode from the rendered pin style so JavaScript and media queries cannot disagree. Full-stage progress uses section height minus pin height; fallback progress uses artwork-track height minus artwork height. Keep the existing pure SVG renderer and one event-scheduled measurement frame.

## Verification

- `npm run build` — client and server builds pass.
- Scoped ESLint — no new errors in changed TSX/test files.
- `npx playwright test e2e/landing-motion.pw.ts` — opening visibility/frame and existing landing regressions pass.
- Inspect desktop 1440×1000 and 1920×800, tablet/short viewports, and 320px/390px mobile stages. Confirm no overlap with navigation, no horizontal overflow, and a clean release into the next section.

## Review and Verification

Completed direct review of the focused diff for acceptance, viewport boundaries and regressions. Independent review agents remain unavailable in this workspace; no independent-review claim is made.

- The prior hero-height fraction let the opening animation complete while the art was offscreen. Progress now uses the actual bounded sticky travel under the measured header.
- Desktop widths at least 901px with heights at least 800px retain the entire hero stage. Smaller or shorter viewports use a separate artwork-only track, leaving copy in normal flow. Compact short-screen artwork remains entirely visible.
- CSS determines the active pin mode; the controller reads that rendered mode, avoiding duplicate JavaScript breakpoint state. No timers, dependencies, wheel handlers or forced scroll restoration were added.
- Reduced motion has no extra pin track and shows the completed static scene. Pause freezes the existing pose; resuming reads the current scroll position.
- Existing SVG choreography, INS volume, operations timelines, application routes and data are untouched. User edits in CREDITS.md and hope-landing.css are excluded.
- Production client/server build and scoped ESLint passed. All 24 landing browser tests passed, including new desktop/mobile visibility and reduced-motion travel checks and the existing reverse-frame, pause, deep-link, route and INS regressions.
- Actual Chromium checks at 1440×1000, 1920×800, 901×800, 900×680, 761×680, 390×844, 320×700 and 844×390 confirmed every opening phase stays visible with no horizontal overflow or browser exceptions. Desktop orbit/layer and mobile orbit captures were visually inspected.

## Suggested Review Order

**Measured opening progress**

- Measure the active sticky stage instead of advancing against the whole hero height.
  [Landing.tsx:142](../../src/pages/landing/Landing.tsx#L142)

**Bounded hero markup**

- Keep desktop copy and artwork together while providing a separate fallback art track.
  [Landing.tsx:201](../../src/pages/landing/Landing.tsx#L201)

**Responsive pin framing**

- Keep the complete sequence visible and remove additional travel for reduced motion.
  [operations-landing.css:54](../../src/pages/landing/operations-landing.css#L54)

**Browser verification**

- Verify all phases stay visible and the hero releases cleanly afterward.
  [landing-motion.pw.ts:527](../../e2e/landing-motion.pw.ts#L527)
