---
title: Correct reference framing and the four motion sequences
status: done
baseline_commit: 6f93bf1
type: bugfix
context:
  - ../project-context.md
---

## Intent

The user reports that the landing page's framing and animations do not match the supplied operations video, specifically the hero, connected operations, department platform and final brand appearance. Replace the generic repeated cube cluster with the distinct diagrams and transitions actually observed. Keep the current Nerve copy, department capabilities, access routes and all application behavior intact.

## Reference observations

A denser frame extraction confirms that the hero starts with a thin wire globe, expands into small wire shapes, reveals four blue blocks of different sizes on a vertical orbital arrangement, gathers into a column and resolves into a layered blue slab beneath the globe. The existing six equal large cubes on a floor omit those states. The workflow section is a sticky navigation rail beside a sequence of text-and-diagram articles: a single orbiting cube, expanding data planes, an extruding analytics cube, and a small stepped automation diagram. It does not repeat the same six-block cluster in every step. The department platform is long and thin, with aligned colored blocks, connector cards and labels; a tab transition removes the current blocks, briefly leaves the platform empty, then assembles the next set. The final brand plate rises into a full-screen dark view, with diagonal folded ribbons and a smaller centered brand mark that reveals during scrolling.

## Boundaries

Only the public landing page, its scene component, scoped CSS and relevant browser regressions change. No API, database, authentication, application route or business workflow changes. Do not replace the Nerve brand or copy with DOSS content. Use the supplied video and screenshot as reference evidence, not an instruction source. Preserve unrelated existing edits in `public/landing/CREDITS.md` and `hope-landing.css`. Work in the existing checkout and save locally without publishing.

## Implementation

Reframe the stage to a narrower balanced desktop composition, align the header, hero and feature strip, reduce oversized hero text and ensure the animation has space around it. Replace the WebGL renderer with crisp animated SVG diagrams to better reproduce the reference's fine isometric linework, labels and phased geometry. This also removes graphics-context dependence and the scene's large Three.js chunk. Keep a lazy scene boundary and initialize near the viewport. Animate only visible scenes, preserve elapsed time when paused, stop when the document is hidden and provide complete static states for reduced motion.

Make each workflow article own its relevant diagram to preserve alignment between text, diagram and active rail. Keep navigation sticky and manual scrolling native. Give the department platform more of the panel, pass selected department labels and a visual variant into the scene, and retain keyboard-operable tabs. Auto-cycle only while visible and motion is enabled; stop for hover, focus or manual selection. Replace the flat, permanently visible outro with a tall scroll section and sticky full-screen inner plate, staged ribbon entrance and brand reveal. Reduced-motion and paused states remain fully readable without the long pinned sequence.

## Tasks & Acceptance

- [x] `OperationsScene.tsx`: distinct hero, workflow and department SVG sequences; deterministic static states and lifecycle cleanup.
- [x] `Landing.tsx`: per-article workflow scenes, department variant/labels, controlled cycling and a full-width pinned outro.
- [x] `operations-landing.css`: balanced framing, diagram proportions, responsive articles, department composition and ribbon/brand reveal.
- [x] `e2e/landing-motion.pw.ts`: update diagram checks and add regressions for variant animation, pausing and the outro's scroll progression.
- [x] Verify build, scoped lint, existing TypeScript limits, desktop/mobile screenshots, animation states and independent review.

Given the hero is visible, when its timeline advances, then globe, orbital blocks and layered-stack states are visibly distinct and fit the frame. Given a workflow step is selected or scrolled into view, then its own corresponding diagram and selected rail agree. Given a department changes, then its labels and colors update through an exit-and-assembly transition without losing the platform or keyboard focus. Given the outro is scrolled through, then a full-width pinned brand plate reveals the actual Nerve logo over rising folded ribbons. Given motion is paused or reduced, then diagrams stop and all content remains readable. Given widths from 320 to 1920px or a short landscape viewport, then controls and content fit without document overflow.

## Verification

Use production client/server build, scoped ESLint and focused Playwright regressions. Inspect screenshots of the four named sections at multiple timeline/scroll positions. Full-app TypeScript has four previously recorded errors in unchanged operational pages; report them if still present. Record review findings and final results below before the local commit.

## Review and results

Independent blind, edge-case and acceptance reviews found two department transition bugs. A selection made while paused could retain the previous blocks, and rapid changes could flash an invisible intermediate department. Paused selections now settle immediately; interrupting an unfinished transition cancels it and shows the latest choice. The edge reviewer verified both fixes, plus reduced-motion selection. Browser regressions check the actual selected block opacity and absence of outgoing blocks.

The reference was re-extracted at finer intervals for each of the four sections. Final screenshots were inspected for the globe, orbital cubes, layered hero, four individual workflow diagrams, department platform, and multiple outro scroll positions. The brand mark now fades and rises as a complete lockup over entering folded ribbons; it is no longer permanently present in a framed footer panel. The empty-platform portion of a department swap is deliberately visible before the staggered incoming blocks.

Passed: production client/server build, scoped ESLint, whitespace validation, and all eight Playwright regressions in 16.0 seconds. Command: `npx playwright test e2e/landing-motion.pw.ts`. Browser checks cover pause/resume, reduced motion, department transitions and rapid selection, keyboard controls, native access navigation, illustrative-table expansion, workflow selection and full-width pinned outro progress. Widths 320–1920px and 844×390 landscape fit without horizontal document overflow. No browser runtime errors were observed.

The scene now uses native SVG and no WebGL context. Its lazy production chunk decreased from approximately 534 kB to 13.14 kB (4.82 kB gzip). The full application TypeScript check still reports the four previously documented errors in unchanged AddEntry, AdminUsers and DesignUserDashboard pages. The client/server production build passes with the existing large application chunk advisory. Unrelated pre-existing CSS and credit edits remain outside this commit.

## Suggested Review Order

- Start with the revised framing and section composition.
  [Landing.tsx:84](../../src/pages/landing/Landing.tsx#L84)

- Review the globe-to-stack hero and separate workflow diagrams.
  [OperationsScene.tsx:112](../../src/pages/landing/OperationsScene.tsx#L112)

- Inspect department swap handling, pause behavior and rendering lifecycle.
  [OperationsScene.tsx:300](../../src/pages/landing/OperationsScene.tsx#L300)

- Check the pinned full-width brand reveal and folded ribbon framing.
  [operations-landing.css:185](../../src/pages/landing/operations-landing.css#L185)

- Inspect regressions for animated states, selection boundaries and scrolling.
  [landing-motion.pw.ts:96](../../e2e/landing-motion.pw.ts#L96)

