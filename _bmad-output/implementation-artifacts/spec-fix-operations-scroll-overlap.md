---
title: Fix operations animation overlap and reference choreography
type: bugfix
created: 2026-11-29
status: done
baseline_commit: ac2eaa3
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-requested fixes">

## Intent

**Problem:** Scrolling blends two full diagrams over the same coordinates, creating overlapping geometry and labels. The INS scene stretches a generic solid column, and the opening cubes start already aligned instead of gathering from different directions as shown in the supplied video.

**Approach:** Replace superimposed scene blending with separate clipped vertical scroll lanes, correct INS to a travelling cube over stepped wire columns with an extended blue face, and make the opening cubes converge from dispersed positions onto one vertical axis as the visitor scrolls.

## Boundaries & Constraints

**Always:** Retain Nerve-only content, black full-width canvas, current proportions, shared pinned operations stage, four workflow controls, existing native document scroll and hash links. Preserve pause/resume, reduced motion, mobile/manual selection, role-based routes and all application architecture and data. Keep unrelated CREDITS.md and hope-landing.css edits untouched. Use the supplied recording as the visual reference.

**Ask First:** New product behavior, dependencies, backend/API/data changes, paid assets, publication or remote changes.

**Never:** Draw adjacent scenes transparently over each other; reintroduce fixed card networks; change functional app workflows, authentication or product claims; claim the original animation source was supplied. Do not replace the accepted hero, department choreography or final brand reveal merely to fix operations transitions.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----------|--------------|---------------------------|----------------|
| Scroll between views | Forward or backward fractional position | Adjacent drawings occupy separate clipped vertical areas; copy/nav stay aligned | Clamp finite progress |
| Fast scroll or direct selection | Skip views or load workflow hash | Show selected scene without stale overlapping geometry | Initialize local scene clock on entry |
| Opening | Scroll from initial entry into section | Right, left and lower cubes gather on one vertical axis | Maintain artwork bounds |
| INS | Enter and watch scene | Cube fills, shrinks, travels up stepped wire columns and reveals blue trailing face | Keep callout clear of cube and columns |
| Pause | Stop while morphing or gathering | Freeze current frame; navigation still reveals selected view | Reuse elapsed clock |
| Reduced motion | Preference enabled | Fully aligned opening and assembled selected scene | Disable decorative frame loop |
| Mobile/short screen | Manual steps and natural scroll | Copy and artwork remain grouped; no clipping or horizontal page overflow | No mandatory sticky story |

</frozen-after-approval>

## Code Map

- `src/pages/landing/OperationsScene.tsx` — SVG geometry, clocks, scene composition and opening/INS drawings.
- `src/pages/landing/ConnectedOperations.tsx` — native scroll measurement, grouped copy/navigation, introduction and closing.
- `src/pages/landing/operations-landing.css` — scoped framing, sticky header and responsive artwork containers.
- `e2e/landing-motion.pw.ts` — signed-out built-page regression tests.

## Tasks & Acceptance

**Execution:**
- [x] `src/pages/landing/OperationsScene.tsx` — put adjacent scenes in individually clipped vertical lanes, preserve one SVG and avoid clock resets at the selected-copy threshold; implement stepped INS movement and scroll-controlled cube convergence.
- [x] `src/pages/landing/ConnectedOperations.tsx` — measure opening scroll progress and pass it to the existing lazy SVG; respect pause and reduced motion without replaying stale hashes.
- [x] `src/pages/landing/operations-landing.css` — contain decorative paint and stop drawings showing through the sticky header; preserve current layout and narrow-screen fit.
- [x] `e2e/landing-motion.pw.ts` — verify non-overlapping scroll lanes in both directions, actual INS travel/face geometry, cube convergence, pause/resume and static reduced-motion states while retaining existing route and department regressions.
- [x] Run scoped lint, production build and the landing browser suite; inspect real screenshots at intermediate scroll positions and representative desktop, tablet, mobile and short viewport sizes.

**Acceptance Criteria:**
- Given fractional operations scroll positions, when advancing or reversing across each boundary, then visible parts of adjacent drawings do not occupy the same pixels and remain within the diagram viewport.
- Given a persistent operations SVG, when selected copy changes during native scroll, then the incoming scene retains its entry clock instead of jumping from an assembled pose back to a wireframe.
- Given the opening at early scroll, when progressing through it, then cubes travel from upper right, left and lower center positions to an aligned vertical stack; scrolling backward reverses the convergence.
- Given the INS scene, when its entry animation runs, then the blue cube shrinks and travels diagonally up a stepped outline structure, with a trailing blue face and a clear Nerve reporting callout.
- Given paused motion, when scrolling the opening, then its cubes retain their pose; after resuming, their pose updates to current scroll. Reduced motion displays a stable assembled opening immediately.
- Given viewports from 320px through 1920px, when navigating or scrolling all scenes, then artwork stays within its section and copy, headings and controls remain readable.

## Design Notes

The reference around 15.6–17 seconds holds three dispersed outlined cubes before aligning them. Around 22–23.5 seconds, the INS equivalent moves a smaller blue cube along stepped wire columns; the long blue face is a trail rather than a fully solid cuboid. Separate vertical drawing lanes reproduce the reference's vertical progression while retaining the existing grouped sticky stage. Each lane needs its own SVG clip because isometric grids extend beyond the nominal drawing height. Do not use opacity blending to hide the collision.

## Verification

- `npm run build` — client and server build successfully.
- `npx eslint src/pages/landing/OperationsScene.tsx src/pages/landing/ConnectedOperations.tsx e2e/landing-motion.pw.ts` — no new lint errors.
- `npx playwright test e2e/landing-motion.pw.ts` — motion, layout, controls and route regressions pass.
- Inspect sampled intermediate transitions with motion paused, opening dispersed/mid/aligned poses, INS initial/moving/completed poses, and mobile artwork containment. Compare to extracted reference frames, not just DOM phase names.

## Review Notes

Completed direct review of the focused diff, acceptance behavior and boundary cases. Independent review agents remain unavailable in this workspace; no independent-review claim is made.

- Replaced opacity-blended drawings with individually clipped 460-unit vertical lanes. Verified the shared SVG survives forward and reverse fractional scroll while lane extents stay disjoint.
- Incoming scenes now start when their lane enters, preserving their clock across the selected-copy threshold. Near-integer scroll positions snap within .001 to prevent rounding from creating a tiny unintended neighboring lane.
- The introduction uses measured native scroll, with convergence beginning after the full dispersed diagram can be seen. Pause retains that measured pose; reduced motion immediately assembles the stack. This scroll-only diagram no longer owns a decorative frame loop.
- INS now shrinks and moves its cube diagonally over seven stepped wire columns, then extends only the trailing blue face. The reporting capsule travels above the head and stays clear of its geometry.
- Scoped paint containment and the opaque sticky header prevent diagrams from showing through navigation or escaping their drawing frame.
- Existing application routes, providers, auth, API and data files are untouched. Pre-existing CREDITS.md and hope-landing.css edits remain excluded.

## Visual Verification

Inspected actual Chromium captures of dispersed, intermediate and aligned opening cubes; three intermediate workflow boundaries; the completed INS staircase; and 320px/761px artwork layouts. Compared the INS geometry with reference frames at 23.12 and 23.49 seconds, and the gathering cubes with reference frames around 15.6–17 seconds. Checked widths 1920, 1440, 900, 761, 390, 320 and short 844px landscape layouts with no page overflow or browser exceptions.

## Verification Results

- Production client and server builds passed; existing large-chunk advisory remains unchanged.
- Scoped ESLint passed.
- All 19 landing browser tests passed, covering scene separation, incoming clock continuity, actual INS motion, reversible convergence and pause, reduced motion, access routes, hero and department regressions.
- The final lower-cube origin was moved farther down within the SVG so its upward convergence is clearly visible. Rebuilt and repeated the three directly affected animation tests; all three passed.
- App typecheck reports the same four pre-existing errors in AddEntry, AdminUsers and DesignUserDashboard. No landing errors were introduced.

## Suggested Review Order

**Scroll composition**

- Separate adjacent drawings spatially while retaining one shared SVG.
  [OperationsScene.tsx:453](../../src/pages/landing/OperationsScene.tsx#L453)

**INS reference choreography**

- Move the cube over stepped wire columns and extend its trailing face.
  [OperationsScene.tsx:285](../../src/pages/landing/OperationsScene.tsx#L285)

**Opening convergence**

- Gather three dispersed cubes onto the same vertical axis.
  [OperationsScene.tsx:328](../../src/pages/landing/OperationsScene.tsx#L328)

**Native scroll and pause**

- Measure the opening pose from scroll while honoring global motion controls.
  [ConnectedOperations.tsx:74](../../src/pages/landing/ConnectedOperations.tsx#L74)

**Paint containment**

- Keep decorative drawings inside their frames and behind opaque navigation.
  [operations-landing.css:42](../../src/pages/landing/operations-landing.css#L42)

**Browser regressions**

- Check separated transitions, reversible gathering and actual INS travel.
  [landing-motion.pw.ts:372](../../e2e/landing-motion.pw.ts#L372)
