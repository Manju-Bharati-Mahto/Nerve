---
title: Full-width black canvas and continuous operations story
status: done
baseline_commit: 202aa21
type: bugfix
context:
  - ../project-context.md
---

## Intent

Remove the cream/taupe spaces around the page so the black canvas reaches every screen edge. Keep the 'Keep your operations connected' subparts together while scrolling, with continuous diagram animation. Replace the unsatisfactory last scroll slide with a restrained, coherent Nerve brand finish. Preserve Nerve copy, intentional light content sections, department interactions and all existing sign-in/access/application behavior.

## Boundaries

Work only on the public landing page, its scoped styles and diagrams, plus focused browser checks. Do not change application providers, API contracts, routes, database data or other product flows. Uncommitted media-credit and previous Hope CSS edits remain untouched. No new library, service, hosting or publication. The request targets the surrounding cream borders; intentional light editorial/module/department sections remain as content bands.

## Approach

Remove the outer stage's padding, width cap, shadow and studio label; use black for the full-width root. Keep readable content widths inside individual sections. Root and stage should touch both viewport edges at all supported widths.

Extract ConnectedOperations as one cohesive presentation component. Desktop/tall viewports use one sticky viewport containing its title, navigation, copy and diagram throughout the complete native scroll sequence. Progress maps continuously across Workspace, Knowledge, Insights and Ask AI. Keep one SVG and one animation clock mounted as adjacent diagram states blend. Copy and navigation change in the same stage. No detached article/diagram pairs or unrelated page position jumps. Navigation links choose the corresponding native scroll position. Short/mobile/reduced-motion layouts use the same grouped panel with manual navigation, avoiding clipping and tall empty sections. All four descriptions stay available through navigation and proper selected/accessibility state.

Replace oversized gray ribbon objects in the final slide with a dark Nerve monogram silhouette and a stable centered actual logo. Reveal the logo while the closing section enters, hold it briefly during a short pin, and finish naturally at the page end. Retain a clear back-to-top control. Paused/reduced-motion visitors see a complete static brand state without hidden content or a long pin. Do not modify the actual logo artwork.

## Code Map

- `Landing.tsx`: remove outer studio caption, integrate unified story, simplify outro markup/progress.
- `ConnectedOperations.tsx`: cohesive scroll/manual walkthrough, navigation and responsive mode.
- `OperationsScene.tsx`: optional continuous sequence blending while retaining standalone hero/department modes.
- `operations-landing.css`: edge-to-edge root, shared panel, responsive fit and restrained final brand reveal.
- `e2e/landing-motion.pw.ts`: border, paired-content, continuous animation, navigation and outro regression checks.

## Tasks & Acceptance

- [x] Remove the outer border and keep all backgrounds flush to the viewport.
- [x] Implement/integrate the continuous shared operations stage and persistent SVG.
- [x] Replace the final ribbon slide with the restrained Nerve brand finish.
- [x] Update focused browser regressions and inspect desktop/mobile/short-height screenshots.
- [x] Complete build, scoped lint and independent behavior/acceptance review; record results.

Given a logged-out visitor at 320–1920px, when the page opens, then the hero, header and stage reach the screen edges on black with no cream outer gutter or document overflow. Given a desktop visitor, when they scroll through the operations section, then title, active copy, navigation and animated diagram remain together in one pinned stage. Given a selected workflow, when native progress or navigation advances, then copy and diagram agree and the same SVG clock continues. Given mobile, short screens or reduced motion, when selecting any workflow, then the current copy and diagram remain grouped, readable and reachable without scroll trapping. Given final-section entry, when the visitor reaches the brand finish, then the actual Nerve lockup reveals smoothly and remains legible over a subtle dark background. Given Pause/reduced motion, all required content remains complete and controls still work.

## Verification

Production client/server build, scoped ESLint and focused Playwright suite. Inspect 1440×1000, 1920×1080, 390×844, 320×700 and 844×390. Verify edge backgrounds, pin continuity, short-height/manual fallback, click/deep-link navigation, SVG identity and pause, department regressions and final logo reveal. Report any existing app-wide TypeScript errors separately from this change.

## Review and validation results

The preliminary blind review found that a stored workflow hash could pull the visitor back to the operations section after resizing or changing reduced-motion preferences. Hash navigation is now applied on initial entry or an explicit hash change, and responsive changes no longer replay stale navigation. A dedicated deep-link/resize regression passes. Remaining parallel reviews could not complete because their execution quota was unavailable; the primary agent completed the focused source and browser acceptance checks directly.

Passed: production client/server build, scoped ESLint, git whitespace checks, and all twelve focused Playwright regressions in 21.6 seconds. Run `npm run build` followed by `npx playwright test e2e/landing-motion.pw.ts`. Coverage includes public access navigation, department behavior, hero animation, pause/reduced motion, black screen edges at 320/390/1440/1920px, shared SVG identity across native operations scroll positions, paired title/copy/diagram visibility, mobile/short-screen manual navigation, and early-entry final brand reveal.

Screenshots were inspected for the full-width hero, desktop and narrow-desktop pinned operations stage, compact mobile navigation, and restrained final brand view. Additional layout probes at 900×680 and 761×680 verified that title, active copy, navigation and diagram fit within the pinned viewport. Mobile and 844×390 landscape use a grouped manual stage with natural page scrolling. No horizontal document overflow or browser runtime errors was observed. The page root, body and HTML canvas remain black while the landing is mounted; the body/HTML styles restore when leaving it.

The four existing application TypeScript errors remain in unchanged AddEntry, AdminUsers and DesignUserDashboard files. Production build succeeds with the existing large application bundle advisory. No API, provider, route, database, package or private application page was modified. The unrelated pre-existing media credits and Hope CSS edits remain unstaged.

## Suggested Review Order

- Start with the unified operations stage and its native scroll progression.
  [ConnectedOperations.tsx:24](../../src/pages/landing/ConnectedOperations.tsx#L24)

- Inspect persistent SVG sequence blending and the shared animation clock.
  [OperationsScene.tsx:307](../../src/pages/landing/OperationsScene.tsx#L307)

- Review the edge-to-edge canvas and grouped responsive layout.
  [operations-landing.css:1](../../src/pages/landing/operations-landing.css#L1)

- Check the restrained closing brand composition and early reveal.
  [Landing.tsx:239](../../src/pages/landing/Landing.tsx#L239)

- Inspect regressions for continuity, viewport edges and navigation.
  [landing-motion.pw.ts:179](../../e2e/landing-motion.pw.ts#L179)

