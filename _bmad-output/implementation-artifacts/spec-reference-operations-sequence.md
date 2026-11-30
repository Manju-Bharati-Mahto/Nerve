---
title: Recreate the reference operations animation sequence for Nerve
type: feature
created: 2026-11-29
status: done
baseline_commit: b861f78
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-requested implementation scope">

## Intent

**Problem:** The operations diagrams currently use fixed node cards and generic charts, which do not reproduce the animation requested in the supplied video. The requested range begins at “Streamline your operations” and ends at “Upgrade your operations.”

**Approach:** Reconstruct the recorded isometric motion in native SVG with an opening wireframe stack, an orbiting workspace cube, a cube flattening into data planes, an extruding insight column, an AI cube assembling on a layered plinth, and a closing connector composition. Retain Nerve-specific capabilities and the existing continuous pinned walkthrough.

## Boundaries & Constraints

**Always:** Keep the edge-to-edge black background and widened page proportions. Preserve existing routes, authentication, role permissions, providers, APIs, database, and actual product behavior. Keep the four operations subparts grouped during desktop scroll, with one persistent SVG across their transitions. Keep mobile/manual navigation, deep links, pause/resume, and reduced motion available. Use Nerve labels, illustrative records and truthful product claims. Preserve unrelated user edits in CREDITS.md and hope-landing.css.

**Ask First:** Any new backend behavior, new product capabilities, paid external asset purchases, publication, or remote repository changes.

**Never:** Embed the recording as the UI; expose DOSS branding or ERP claims; change the hero, department blocks, or final Nerve brand reveal; replace existing providers or functional architecture. Do not describe a reconstruction as the original source animation.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Desktop | Native scroll across four views | Shared stage advances matching Nerve copy and geometry without detached subparts | Clamp scene progress |
| Navigation | Select workflow or load #workflow-N | Correct view and diagram, including backtracking | Ignore invalid indices |
| Mobile or short screen | Manual view selection | Grouped copy and diagram, no clipping or horizontal overflow | Natural document height |
| Reduced motion | System preference enabled | Fully assembled static compositions, accessible controls | No animation loop |
| Paused | Global motion off | Freeze exact frame; manual navigation shows selected composition | No reset of elapsed clock on resume |
| Visibility | Scene offscreen, tab hidden, unmounted | Suspend or release animation frames and observers | No background work |

</frozen-after-approval>

## Code Map

- `src/pages/landing/OperationsScene.tsx` — decorative SVG geometry, shared clock, existing hero and department animation.
- `src/pages/landing/ConnectedOperations.tsx` — sticky grouped workflow and native scroll navigation.
- `src/pages/landing/operations-landing.css` — scoped landing layout, responsive motion styles.
- `e2e/landing-motion.pw.ts` — browser coverage using built assets and mocked signed-out API.

## Tasks & Acceptance

**Execution:**
- [x] `src/pages/landing/OperationsScene.tsx` — replace four generic diagrams and their unused annotation code with the recorded geometry and staged motion; add opening and closing modes using the existing clock, keeping hero and department behavior intact.
- [x] `src/pages/landing/ConnectedOperations.tsx` — add Nerve opening and closing compositions and remove the boxed diagram header/footer from operations views; preserve existing scroll, hash and manual-selection behavior.
- [x] `src/pages/landing/operations-landing.css` — style the open technical drawings and opening/closing compositions, maintain wide black canvas and mobile fit, remove obsolete diagram-only rules.
- [x] `e2e/landing-motion.pw.ts` — replace obsolete card-label assertions with meaningful sequence/geometry checks and cover intro/outro, paused navigation, reduced motion and continuity.
- [x] Verify production build, scoped lint, browser suite and actual screenshots at desktop and narrow mobile sizes; review the focused diff and preserve unrelated modifications.

**Acceptance Criteria:**
- Given the operations opening, when it enters view, then a vertical stack of three outlined isometric cubes appears beneath “Streamline your operations,” followed by Nerve-specific context.
- Given Workspace, when its animation plays, then a wire cube fills blue, shrinks into a central core and reveals three elliptical orbital paths with moving Nerve capability labels.
- Given Knowledge, when its animation plays, then the filled cube compresses into a thin blue diamond surrounded by outlined data planes and illustrative field names.
- Given Insights, when its animation plays, then one blue block extrudes vertically against neighboring wire columns; the diagram does not imply fabricated performance statistics.
- Given Ask AI, when its animation plays, then layered wire foundations and blue plinths assemble under a small AI cube with Nerve knowledge labels.
- Given the end of the walkthrough, when scrolling onward, then “Upgrade your operations” appears between curved wire connectors and a working Open workspace link.
- Given any operations view, when pausing or enabling reduced motion, then motion stops; navigating still reveals the selected view, with no change to actual application workflows or data.
- Given a viewport from 320px to 1920px wide, when viewing the sequence, then artwork and copy remain readable and no horizontal page overflow occurs.

## Design Notes

The recording is the visual authority. Its source assets were not supplied and the current public DOSS site has changed, so the implementation is a frame-informed reconstruction. Use thin gray wireframes, saturated royal-blue solid faces, small white capsules and open black space. Do not replace those mechanics with fixed rectangular card networks or ordinary bar charts. All drawings remain decorative and their parent supplies an accessible Nerve description. Reuse the existing visible-only animation clock and the native scroll controller rather than introducing a dependency.

## Verification

**Commands:**
- `npm run build` — client and server builds succeed.
- `npx eslint src/pages/landing/OperationsScene.tsx src/pages/landing/ConnectedOperations.tsx e2e/landing-motion.pw.ts` — no new lint errors.
- `npx playwright test e2e/landing-motion.pw.ts` — landing interaction and motion regressions pass.
- `npx tsc --noEmit -p tsconfig.app.json` — compare against known existing unrelated type errors.

**Visual checks:** Inspect opening, all four assembled views and closing at 1440px; inspect 320px/390px layouts, pause behavior and progressive scroll transitions. Compare cube scale, thin lines, orbital paths, data-plane flattening, extrusion and AI stack against video frames around 17–26 seconds.

## Review Notes

Completed direct diff review for acceptance, boundary conditions and unintended changes. Independent review agents were unavailable in this workspace; no independent-review claim is made.

- Fixed readiness observation to inspect all intersection entries, so direct workflow links initialize artwork even when the opening is offscreen.
- Preserved one SVG and clock across native scroll, initial workflow hashes, mobile selection and pause/resume. Browser checks verify visible geometry shrinks/extrudes, not just phase attributes.
- Removed fixed operations card networks, chart-like columns, duplicated diagram headings and obsolete annotation code. Hero/department geometry and application routes remain intact.
- Moved closing connector endpoints outside the heading and scaled their mobile composition into view.
- Existing position tests assumed less than half a pixel of rounding. New content changes fractional offsets; tolerance is now one pixel without weakening stage-containment checks.
- No dependency, provider, API, auth, database or data-model changes. Pre-existing user edits in CREDITS.md and hope-landing.css are excluded from the change.

## Verification Results

- Production client and server builds passed; existing large-chunk advisory remains.
- Scoped ESLint passed.
- All 16 landing browser tests passed, including persistent scroll stage, reduced motion, pause/navigation, route access, department animation, opening/closing geometry and black edge-to-edge canvas.
- Actual Chromium layout checks at 1920×1080, 1440×1000, 900×680, 761×680, 390×844, 320×700 and 844×390 passed with no horizontal overflow, clipped pinned content or browser exceptions.
- Desktop opening, four static views, closing and 320px mobile compositions visually inspected.
- App typecheck retains four existing errors: AddEntry priority type, AdminUsers updateRole, and two DesignUserDashboard last_paused_at omissions. No landing type errors.
- Pixel-identical parity cannot be certified from a perspective video recording without its source assets; this is a native SVG reconstruction of the observed sequence.

## Suggested Review Order

**Sequence and scroll continuity**

- Keep the four workflow steps grouped between the reference opening and closing.
  [ConnectedOperations.tsx:130](../../src/pages/landing/ConnectedOperations.tsx#L130)

**Recorded geometry and motion**

- Replace card networks with orbit, plane, extrusion and layered-cube compositions.
  [OperationsScene.tsx:236](../../src/pages/landing/OperationsScene.tsx#L236)

**Pause and step transitions**

- Preserve the shared clock while starting each newly selected transformation.
  [OperationsScene.tsx:412](../../src/pages/landing/OperationsScene.tsx#L412)

**Responsive framing**

- Frame opening and closing drawings on the existing full-width black canvas.
  [operations-landing.css:128](../../src/pages/landing/operations-landing.css#L128)

**Browser regression coverage**

- Verify geometry, navigation, motion controls and Nerve access routes.
  [landing-motion.pw.ts:283](../../e2e/landing-motion.pw.ts#L283)
