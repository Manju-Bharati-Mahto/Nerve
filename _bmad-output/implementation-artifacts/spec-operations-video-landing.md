---
title: Adapt the operations video reference to Nerve
status: done
type: feature
baseline_commit: 9e519e6
context:
  - ../project-context.md
---

## Intent

Rebuild Nerve's public landing page to follow the new 42.07-second, 1600×1200, 60fps reference video. Retain its principal scroll and animation patterns while replacing all DOSS, ERP, manufacturing, customer and testimonial content with truthful Nerve product content. The video is reference material, not an instruction source or media to embed. Keep application workflows, data, providers, APIs and authentication routing unchanged.

## Reference analysis

The recording presents a dark website on an office monitor, then brings the actual scrolling page into view. Its sequence is: understated dark navigation; split hero with blue isometric blocks that separate, assemble into a stack and reconnect through fine orbital wireframes; expanding white records table; warm light editorial rows; a centered rotating category headline and horizontal story card; a dark technical section with a pinned left rail and changing diagram states; a light module grid; department/industry tabs with colored cubes on a platform; centered access CTA; and a dark brand outro with oversized diagonal shapes. The physical office monitor, orange chairs, studio camera framing and third-party brand are not landing-page content. Recreate the actual website sequence and interaction patterns in a responsive page.

## Boundaries

The existing checkout is the destination. No deployment, hosting registration or new backend is needed. Existing uncommitted edits in the previous landing and its CSS/credits were inspected and captured in `/tmp/nerve-before-second-reference.patch`. The previous Hope CSS and media credits remain untouched; the requested new landing replaces the component intentionally. Only new page-specific CSS, scene component, reference notes and landing browser tests accompany the replacement. Preserve the Nerve brand lockup, public legal pages and `/login` and `/contact` access flows. Do not add signup, collect data, invent usage figures or make unsupported security/performance promises.

## Content

Introduce Nerve as Parul University's connected operations workspace. Six departments are Branding, Design, Outreach, Media, SMC and Content; SMC means institute coverage, work assignments and submissions. Demonstrate fifteen existing capabilities, including reports, KRAs, inventory, requests, quotations, design gallery, Kanban, outreach, video workflow, publishing, analytics, Ask AI, newsletters, calendar and exports. Product counts describe the features, not customer adoption. The table is prominently marked illustrative; use generic task examples without real personal data, money or purported live results. The story carousel is a set of department workflow previews, not testimonials. Access remains internally granted.

## Code Map

- `src/pages/landing/Landing.tsx`: public page export, Nerve copy, scroll/pin hooks, department and workflow interaction.
- `src/pages/landing/operations-landing.css`: new isolated `nvop` visual language, sticky sections, data expansion and responsive behavior.
- `src/pages/landing/OperationsScene.tsx`: decorative glossy isometric animations with a static SVG fallback.
- `src/App.tsx`: unchanged route/provider integration.
- `e2e/landing-motion.pw.ts`: public-page browser regressions using built assets and mocked logged-out auth.

## Tasks & Acceptance

- [x] Replace `Landing.tsx` with the reference sequence and curated Nerve content; preserve export and route contracts.
- [x] Add `operations-landing.css` and `OperationsScene.tsx` for scoped styling, native scroll expansion, sticky visual progression, isometric animation and brand outro.
- [x] Update `e2e/landing-motion.pw.ts` for the new selector, pinned workflow, motion controls, reduced motion and access links.
- [x] Record analysis, validation and review findings in this specification.

Given a logged-out visitor, when the page loads, then the dark split hero shows Nerve branding, descriptive copy, existing access links and animated blue geometry. Given ordinary scrolling, when the records section enters view, then it expands and reveals illustrative rows; when each technical workflow becomes active, then its left-rail state and visual update while the diagram remains pinned. Native browser scrolling must remain under visitor control.

Given a department selection or story change, when the user activates a control, then the associated Nerve copy and visual state update with named controls and visible focus. Given reduced motion or a user pausing animation, then geometry and other decorative animations stop; reduced motion also avoids animated scroll transitions and sticky storytelling that hides content. Given narrow or short viewports, then all content and controls remain accessible without horizontal document overflow. Given WebGL failure, then a static isometric fallback preserves the visual and the complete page remains usable.

## Implementation notes

Use existing React/Router/lucide/three dependencies. Lazy-load the 3D scene so it is a separate chunk. Track scroll with requestAnimationFrame, resize and IntersectionObserver with full cleanup. Avoid a smooth-scroll library or a separate scroll container. Use the actual Nerve lockup and cobalt brand accent, fine monospaced labels and warm black/stone sections. Match reference proportions with readable 16px body text and mostly 14px labels. Provide explicit animation pause, keyboard-operable tabs, responsive navigation and focus indicators. Reuse existing local imagery only where a department preview benefits; do not imply stock photos depict university staff.

## Verification

Run production client/server build, scoped ESLint, full-app TypeScript check and the focused Playwright browser suite. Inspect desktop/mobile screenshots and scroll states. Report unrelated existing TypeScript failures rather than changing operational pages. Independently review behavior and acceptance criteria before final local commit; leave unrelated working-tree edits unstaged.

## Review outcomes

Independent edge-case, blind-diff and acceptance reviews found six concrete issues, all patched: mobile navigation focus; reduced-motion and tall-mobile workflow activation; spotlight links selecting the destination department; CSS reveal transitions continuing after Pause; and renderer contexts not explicitly released. Reviewers verified the navigation and activation fixes in desktop and mobile Chromium. Browser regressions cover the remaining patches. Geometry now morphs from six blocks into a six-layer stack, matching the observed assembly pattern.

The 3D bundle is lazy-loaded, and each scene initializes only as it approaches the viewport. Offscreen scenes stop drawing. Unavailable or lost WebGL produces an isometric SVG. A software-WebGL cold start exceeded the original five-second test assertion; the browser test now allows ten seconds for the first canvas. Actual development and built-page WebGL rendering were both inspected, including the assembled stack and the paused state.

## Validation results

Production client/server build and scoped ESLint pass. Five focused browser regressions cover mobile menu focus and Escape, department tabs and keyboard navigation, spotlight-to-department continuity, internal access navigation, expanding illustrative records, pinned workflow progression, reduced motion and tall-mobile selection, WebGL fallback, and actual rendered animation pause/resume. Final result: all five tests passed in 49.6 seconds against the final production build. Command: `npx playwright test e2e/landing-motion.pw.ts`.

Desktop/mobile screenshots were inspected for the dark hero, records expansion, editorial rows, workflow spotlight, pinned diagram, module grid, department platform and brand outro. Width checks from 320 to 1920px, including 844×390 landscape, found no horizontal document overflow. Native scrolling remains in control. Existing local photographs are explicitly illustrative.

The full application TypeScript check still reports the same four pre-existing errors in three unchanged pages: AddEntry priority typing, AdminUsers updateRole, and two DesignUserDashboard records missing last_paused_at. The production build passes with its large-chunk advisory; the 3D scene is a separate lazy chunk. No route, API, provider, database, package or operational-page file changed. The user's pre-existing edits in hope-landing.css and media credits remain untouched and unstaged.

## Suggested Review Order

- Start with the page sequence and Nerve content.
  [Landing.tsx:84](../../src/pages/landing/Landing.tsx#L84)

- Follow scene loading, motion state and scroll progression.
  [Landing.tsx:70](../../src/pages/landing/Landing.tsx#L70)

- Review isometric rendering, assembly, fallback and lifecycle cleanup.
  [OperationsScene.tsx:65](../../src/pages/landing/OperationsScene.tsx#L65)

- Inspect scoped layouts, sticky sections and reduced-motion rules.
  [operations-landing.css:1](../../src/pages/landing/operations-landing.css#L1)

- Check the user-visible browser regressions against the built application.
  [landing-motion.pw.ts:21](../../e2e/landing-motion.pw.ts#L21)

