---
title: Hope Rise motion reference adapted to Nerve
status: done
baseline_commit: 5f6fe8c
---

## Goal and constraints

Rebuild the existing public landing page using the visual sequence and motion patterns in the user-supplied `hope rise.mov`. All public-facing copy must describe Nerve, Parul University's internal operations platform. Preserve authentication redirects, application architecture, API contracts, operational data, legal content and existing access routes. Work only in the existing checkout. No hosting or publishing is requested.

The reference is a 23.8-second recording, 1600×1200 at 30 fps. Its studio presentation uses a cream screen on a taupe background, oversized black type, a green accent, inline moving footage, rounded cards and human imagery. Its progression is hero, hover cards, pinned changing counters with a rising cream wave, compact selector, centered photo carousel, full-bleed video, feature-card slider, floating portrait CTA and footer. Recording-camera tilt is presentation framing; the actual page must remain readable and responsive. Recreate the scroll and video mechanics with Nerve content, rather than replaying the recording or importing charity copy.

## Implementation

Replace the old DOSS-style landing component and introduce separately scoped CSS. Keep `landing.css` for the existing legal pages. Use native scroll, sticky positioning, requestAnimationFrame and IntersectionObserver for scroll motion; use the already-installed Embla carousel for draggable, keyboard-operable sliders. No new runtime dependency is necessary. Reuse Nerve's actual brand lockup. Self-host optimized creative-team footage and illustrative photography; record their sources and license in the asset directory.

Use the existing six departments: Branding, Design, Outreach, Media, SMC and Content. Describe SMC as institute coverage and submissions. Counters describe the product: six departments, fifteen capabilities and one connected workspace. Derive counts from the actual page data. Do not claim adoption, impact, donation totals, testimonials or customer relationships. The selector only previews a department's existing workflows; it stores and submits no data. Access remains through `/login` and `/contact`.

Use warm white and cream panels, generous spacing, large tightly set headings, bright green pill buttons and purple Nerve branding. Hero footage sits inside the headline capsule. Hover cards change fill and circular icon color. A tall impact section pins its heading and switches animated product counters while an arched cream field rises with scroll. Department cards use centered active imagery, desaturated neighboring cards and swipe/arrow navigation. Full-width looping footage supports a Nerve workflow overlay. Module cards slide horizontally. Closing circles float with scroll around a stable CTA.

Motion respects prefers-reduced-motion, offers explicit video controls, pauses footage offscreen and cancels observers/frames on unmount. Mobile must retain the sequence with legible text, touch controls, no horizontal document overflow and a usable menu. Keyboard users must reach every control with visible focus. Button names and selected-state announcements must identify their purpose. No animations should hide required content indefinitely.

## Tasks & Acceptance

- [x] Replace `src/pages/landing/Landing.tsx` with the curated page, preserving the existing export and route integration.
- [x] Add `src/pages/landing/hope-landing.css` scoped to the new landing; preserve legal-page styling and content.
- [x] Add compressed, self-hosted footage, poster and photographs under `public/landing`, with source credits.
- [x] Given a logged-out desktop visitor, when they scroll, then the reference sequence appears with functioning pinned counters, wave, video capsule, cinematic video and floating CTA imagery.
- [x] Given a visitor using the department selector or carousel, when they choose another department, then truthful department details and active states update; access buttons still target existing routes.
- [x] Given a mobile or reduced-motion visitor, when they browse, then all content remains readable and accessible, overflow is contained and reduced-motion videos require play.
- [x] Given the existing product, when this change is applied, then authentication, application workflows, architecture and stored data are untouched.
- [x] Verify scoped lint, application TypeScript/build, browser rendering at desktop/mobile, controls, navigation and reduced motion; document any pre-existing failures precisely.

## Validation

Passed: production client/server build, scoped ESLint, git diff whitespace checks, and all three persisted Playwright tests in `e2e/landing-motion.pw.ts`. Run browser regressions after `npm run build` with `npx playwright test e2e/landing-motion.pw.ts`; tests serve the built assets through Playwright and mock logged-out auth without a backend or database.

Browser checks covered desktop 1440×1000, mobile 390×844, 320px navigation, and landscape 844×390. A separate acceptance review checked widths from 320 through 1600px. Confirmed no horizontal document overflow, department/carousel updates, existing contact navigation, looping video playback, offscreen pause, explicit pause/resume, reduced motion and visible pinned labels. Screenshots were inspected for the hero, selector, department carousel, impact wave, full-bleed footage and floating CTA.

Full application TypeScript checking remains blocked by four pre-existing errors in three unchanged files: `AddEntry.tsx` priority type, `AdminUsers.tsx` missing updateRole, and two `DesignUserDashboard.tsx` objects missing last_paused_at. These files were not modified. The production build passes with the existing large-bundle advisory.

## Review outcomes

Independent blind, edge and acceptance reviews identified autoplay rejection recovery, JavaScript carousel reduced motion, counter contrast and short-viewport pinned content. Fixed explicit media play retries, reduced Embla duration to zero when requested, darkened counter text and added a compact short-height layout. Added regressions for phone selection/access, rejected autoplay/manual playback and landscape counter visibility. Acceptance review found no remaining concrete violations.

## Suggested Review Order

**Page and motion**

- Start with the curated page sequence and preserved access links.
  [Landing.tsx:168](../../src/pages/landing/Landing.tsx#L168)

- Follow explicit video controls and offscreen playback handling.
  [Landing.tsx:35](../../src/pages/landing/Landing.tsx#L35)

- Review pinned counter progression and the rising cream wave.
  [Landing.tsx:82](../../src/pages/landing/Landing.tsx#L82)

- Check scoped visual design, responsive layouts and reduced motion.
  [hope-landing.css:1](../../src/pages/landing/hope-landing.css#L1)

**Verification and assets**

- Inspect browser regressions for access, motion preferences and landscape readability.
  [landing-motion.pw.ts:1](../../e2e/landing-motion.pw.ts#L1)

- Review illustrative media origins and license references.
  [CREDITS.md:1](../../public/landing/CREDITS.md#L1)
