---
title: Make landing motion scroll deterministic and fill INS in 3D
type: bugfix
created: 2026-11-29
status: done
baseline_commit: 63389bc
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-requested implementation scope">

## Intent

**Problem:** The highlighted INS bar has only a long left face, leaving its right side hollow. Most diagram details still run on elapsed-time clocks, so waiting changes the image independently of scroll and returning to the same scroll position does not restore the same frame.

**Approach:** Render INS as a complete opaque isometric column, with both sides extending to the same base. Make decorative landing motion a deterministic function of native scroll, following the accepted Streamline assembly. Give each operations scene a visible scroll interval for its transformation before advancing to the next scene.

## Boundaries & Constraints

**Always:** Preserve Nerve copy, actual application workflows, role permissions, routes, APIs, providers, database and records. Retain edge-to-edge black layout, current proportions, grouped operations stage, non-overlapping clipped transitions and manual navigation. Keep reduced-motion static states, motion pause, deep links and mobile access. Preserve unrelated dirty edits in CREDITS.md and hope-landing.css.

**Ask First:** New product capabilities, dependencies, backend/data changes, publication or remote changes.

**Never:** Use autonomous frame loops or autoplay timers to drive decorative landing motion. Leave a hollow right face on the highlighted INS bar. Remove department controls or content. Claim live data in decorative drawings. Reintroduce overlapping crossfades.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Idle | Hold scroll position | Exact diagram frame remains unchanged | No decorative clock |
| Reverse | Return to earlier scroll offset | Restore identical geometry and labels | Clamp finite progress |
| Operations | Scroll through four scene intervals | Transform fully visible scene, then transition to next | Separate clipped lanes |
| INS | Scrub to assembled frame | Top and both sides form a complete opaque prism | Shared projected face coordinates |
| Direct navigation | Click step or load workflow hash | Selected view shown at its completed frame | Ignore invalid indices |
| Mobile or short viewport | Select view and scroll artwork into view | Selected artwork scrubs locally, grouped with its copy | Natural document height |
| Pause | Disable motion, then scroll | Freeze decorative pose; explicit controls still select views | Resume from current scroll |
| Reduced motion | System preference | Stable assembled artwork and usable manual controls | No pinned mandatory animation |
| Departments | Select tab or keyboard direction | Correct content and cubes immediately reflect selection at current frame | No stale outgoing cubes |

</frozen-after-approval>

## Code Map

- `src/pages/landing/OperationsScene.tsx` — SVG renderer and existing time-based clocks.
- `src/pages/landing/ConnectedOperations.tsx` — operations scroll measurement, navigation and introduction/closing.
- `src/pages/landing/Landing.tsx` — hero, department previews, sheet, reveals and outro controllers.
- `src/pages/landing/operations-landing.css` — timed decorative CSS and responsive layout.
- `e2e/landing-motion.pw.ts` — signed-out landing browser regressions.

## Tasks & Acceptance

**Execution:**
- [x] `src/pages/landing/OperationsScene.tsx` — replace clocks/epochs with explicit frame inputs; render INS with full-height opaque faces; make hero, workflows, department assembly and closing drawings deterministic.
- [x] `src/pages/landing/ConnectedOperations.tsx` — provide four scroll intervals with transformation dwell and separate transitions; target completed frames for navigation/hash; supply local mobile and closing progress.
- [x] `src/pages/landing/Landing.tsx` — feed hero and department frame progress, remove preview autoplay, drive reveals/access/outro from scroll, preserve manual selection and pause.
- [x] `src/pages/landing/operations-landing.css` — remove timed decorative keyframes/transitions; preserve interaction feedback, layout and reduced-motion behavior.
- [x] `e2e/landing-motion.pw.ts` — replace elapsed-time assumptions with geometry assertions, idle stability and exact frame restoration; retain route, keyboard, reduced-motion, containment and opening regressions.
- [x] Build, lint and run browser checks; inspect INS solid faces and intermediate scrub frames at desktop and narrow mobile widths.

**Acceptance Criteria:**
- Given the completed INS view, when examining the blue bar, then its top and both side faces remain opaque through the full height, matching one isometric column.
- Given any diagram at a fixed scroll position, when waiting, then its SVG does not advance on its own.
- Given an intermediate operations frame, when scrolling forward and returning to the same offset, then identical SVG geometry returns without replay or clock-reset artifacts.
- Given the grouped operations sequence, when scrolling each scene interval, then its construction is visible before the next separate drawing enters; copy and navigation follow that transition.
- Given the hero, department assembly or closing connectors, when advancing or reversing scroll, then their pose follows scroll continuously and remains still when scrolling stops.
- Given existing manual department controls, when selecting a department, then the same Nerve content remains accessible without autoplay changing the selection afterward.
- Given paused or reduced motion, when navigating, then controls remain usable and animation frames obey the selected motion setting.
- Given representative 320–1920px widths and short screens, when using the page, then content remains grouped with no horizontal overflow.

## Design Notes

Native scroll remains the only animation driver. A single event-scheduled RAF may coalesce scroll measurements; it must not schedule itself indefinitely. Existing SVG drawing formulas can use a normalized progress converted to their former timeline units, preserving choreography while making it reversible. Operations devote the initial portion of each unit interval to construction and the remainder to the vertical transition, with the final scene having its own complete interval. Manual and reduced-motion entry points show an assembled pose. INS uses the existing opaque block projection for both sides instead of a single transparent curtain.

## Verification

- `npm run build` — production client/server builds pass.
- Scoped ESLint for changed TS/TSX files — no new errors.
- `npx playwright test e2e/landing-motion.pw.ts` — interaction and scroll-motion checks pass.
- App typecheck — compare with known unrelated errors.
- Inspect completed and intermediate INS frames, stopped-scroll stability, reverse-frame identity, all operations boundaries, hero/departments and mobile layouts.

## Review Notes

Completed direct review of the focused diff, edge cases and acceptance behavior. Independent review agents remain unavailable in this workspace; no independent-review claim is made.

- Replaced the one-sided INS curtain with the shared opaque prism projection. Both side faces extend 220 units and meet the same projected base; the top and label remain attached.
- Removed the renderer clock, scene epochs, department swap timers, preview autoplay and timed decorative CSS. Drawing functions now consume explicit scroll frames; idle and reverse-frame identity are covered by actual SVG comparisons.
- Added four complete operations intervals: construction through .72, a brief completed hold, then the existing separately clipped transition after .78. Direct links target .75 in the selected interval, displaying a completed view.
- Normal desktop navigation follows the native smooth scroll without setting the destination diagram before the document moves. Paused navigation can explicitly select a completed view.
- Mobile manual selection anchors its completed pose to the current document scroll offset, preventing a backward jump on the next forward scroll.
- Added root layout observation so font/layout changes cannot leave stale progress measurements. Browser tests wait until the landing page is mounted and its fonts are ready before checking exact frame restoration.
- Retained one persistent SVG, non-overlapping lanes, responsive layouts, keyboard and department controls, reduced-motion static views and pause/resume behavior. Content, app providers, routes, auth, APIs and records are unchanged.
- Unrelated CREDITS.md and hope-landing.css edits remain excluded.

## Verification Results

- Production client and server builds passed; existing large-chunk advisory remains.
- Scoped ESLint passed.
- All 21 landing browser tests passed. Coverage includes equal-height opaque INS faces, idle stability, exact reverse-frame restoration for hero/workflows/departments/closing, paused navigation, mobile continuity, reduced motion, deep links, keyboard controls and clipped transition separation.
- Actual Chromium layout checks at 1920×1080, 1440×1000, 900×680, 761×680, 390×844, 320×700 and 844×390 passed without overflow, clipped pinned content or browser exceptions.
- Inspected completed desktop/mobile INS screenshots and sampled frames across all four intervals. No autonomous animation loops or autoplay timers remain in the landing sources.
- Application typecheck retains four known pre-existing errors in AddEntry, AdminUsers and DesignUserDashboard; no landing type errors were found.

## Suggested Review Order

**Scroll intervals and navigation**

- Complete each construction before transitioning; keep manual and hash navigation aligned.
  [ConnectedOperations.tsx:9](../../src/pages/landing/ConnectedOperations.tsx#L9)

**Solid INS volume**

- Fill both full-height side faces using the shared opaque projection.
  [OperationsScene.tsx:250](../../src/pages/landing/OperationsScene.tsx#L250)

**Deterministic renderer**

- Render every pose solely from explicit progress inputs.
  [OperationsScene.tsx:358](../../src/pages/landing/OperationsScene.tsx#L358)

**Hero and page motion**

- Drive hero, department assembly, reveals and outro from scroll and current layout.
  [Landing.tsx:135](../../src/pages/landing/Landing.tsx#L135)

**Decorative CSS**

- Remove autonomous keyframes while retaining interaction feedback.
  [operations-landing.css:190](../../src/pages/landing/operations-landing.css#L190)

**Browser acceptance**

- Verify idle stability, reverse identity, pause and complete INS face geometry.
  [landing-motion.pw.ts:359](../../e2e/landing-motion.pw.ts#L359)
