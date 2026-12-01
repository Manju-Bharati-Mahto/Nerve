---
title: Align public information pages with the Nerve management brand
type: bugfix
created: 2026-12-01
status: done
baseline_commit: f88723b
context:
  - ../project-context.md
---

<frozen-after-approval reason="user-authorized brand and content alignment">

## Intent

**Problem:** Privacy, Terms and Request Access share an outdated hand-drawn Nerve wordmark and an inline-styled layout that does not match the platform's management-system identity. The user wants the correct navigation logo and aligned page layout/content.

**Approach:** Replace the placeholder with the shared official BrandLogo SVG. Give the three pages a single responsive information-page shell using the platform's existing theme tokens, consistent navigation, aligned page gutters, clear heading hierarchy, section navigation and readable content. Refine wording around operations management, roles, work records and administrator-managed access.

## Boundaries & Constraints

**Always:** Reuse the existing official logo and saved account accent; keep light/dark readability, current public routes, /signin entry, existing administrator-led access and policy intent. Keep headings and prose accessible, and avoid mobile horizontal overflow. Scope styling to these three pages.

**Ask First:** Introducing public registration, a request submission service, changing access rules, or inventing institutional legal policies.

**Never:** Change authentication, business data, dashboard layout or landing animations. Do not add compliance certifications, retention deadlines, security guarantees, support addresses or forms unsupported by the existing product. Do not publish or push.

## I/O & Edge-Case Matrix

| Scenario | Input / State | Expected Behavior | Error Handling |
|----------|---------------|-------------------|----------------|
| Public route | /privacy, /terms, /contact | Official Nerve logo, corresponding title and clear sections | No authentication required |
| Saved appearance | Light/dark with a selected primary | Logo follows the selected accent; surfaces and wordmark remain readable | Existing appearance fallback remains authoritative |
| Narrow screen | 320px or 390px viewport | Logo, Sign in and navigation remain usable; content stacks cleanly | No clipped text or horizontal scrolling |
| Section navigation | On-this-page anchor or bookmarked section | Correct section is visible below the header | Unknown anchors leave the page readable |
| Route change | Navigate among public pages | Current-page indication and document title update; new content starts at top | Existing router handles unknown paths |
| Access request | User needs an account | Clear administrator-led instructions for the six departments | No fake submission success or public signup |

</frozen-after-approval>

## Code Map

- `src/pages/landing/legal.tsx` — existing shared Privacy/Terms/Contact shell and placeholder logo; owns page copy and public links.
- `src/components/BrandLogo.tsx` — official theme-aware Nerve/Parul SVG lockups, reused unchanged.
- `src/pages/landing/legal.css` — new, scoped information-page layout consuming existing neutral and primary tokens.
- `src/pages/landing/operations-landing.css` — reference for established public typography and brand presentation; unchanged.
- `e2e/public-information.pw.ts` — browser coverage for logo identity, navigation, responsive alignment, themes and access instructions.

## Tasks & Acceptance

**Execution:**
- [x] Replace the drawn Wordmark in `legal.tsx` with BrandLogo and build a semantic, shared navigation/hero/content/footer shell.
- [x] Add scoped responsive styles in `legal.css`, using existing platform colors and typography without changing global CSS.
- [x] Refine the three page contents to Nerve operations-management language while preserving existing policy principles and administrator-managed access.
- [x] Verify official SVG identity and selected accent, light/dark rendering, 320/390/1440px layouts, section anchors, sign-in/home links and public route changes in the browser.
- [x] Build the client/server, inspect representative screenshots and review the final diff; document evidence and commit only this task.

**Acceptance Criteria:**
- Given any of the three pages, when navigation renders, then its logo uses the same official asset as the rest of Nerve rather than the drawn placeholder.
- Given a saved color preference, when any public information page loads, then the logo follows it and the wordmark reads against the selected surface.
- Given desktop or mobile, when reading the page, then header, main content and footer share consistent gutters, sections have clear headings, and navigation remains available.
- Given Request Access, when reading the instructions, then users understand who grants access and how existing accounts sign in without encountering a new registration workflow.
- Given Privacy or Terms, when reading the page, then product wording is precise and no unsupported compliance or security promises have been introduced.

## Spec Change Log

## Design Notes

Use the existing shared theme rather than fixing every page to dark brown. The logo asset should remain unmodified; its CSS variables already handle account accent and wordmark colors. Avoid importing the old landing stylesheet or changing shared landing styles. Use a reusable section model so headings and table-of-contents links cannot drift across the three pages. Copy edits are product clarification of existing page text, not a newly asserted institutional policy. Independent review agents remain unavailable; perform direct acceptance, edge-case and diff review.

## Verification

- Production client/server build.
- Focused browser tests with intercepted API fixtures, including all three pages in dark/light/custom-accent modes and narrow viewports.
- Visual inspection of desktop and mobile policy/access screenshots.
- Confirm only public-information files, focused browser coverage and this spec change.

## Review and Verification Results

Direct acceptance, edge-case and diff review completed. No independent review agents were available.

- Replaced the hand-drawn Wordmark with the unchanged shared BrandLogo. Browser checks compare the rendered viewBox and first SVG path against the official source asset on all three routes.
- Verified saved rose accents and contrasting wordmarks in light and dark mode. Shared neutral/primary tokens keep the pages consistent with the management platform.
- Verified aligned header/main/footer gutters and zero horizontal overflow at 1440px, 390px and 320px. Visually inspected desktop dark Privacy and mobile light Request Access renders.
- Added a scoped shared layout, sticky section navigation, current-page navigation, document titles, footer links and keyboard-accessible skip navigation.
- Preserved administrator-led account setup for all six departments, /signin entry, existing privacy/terms principles and approved sharing/export workflows. Removed the inaccurate absolute claim that the platform cannot publish publicly, consistent with its existing publishing tools; no new legal or compliance guarantees were asserted.
- Fixed a paragraph-spacing specificity issue found during visual review and avoided implying that every authorized account must use a university-domain email.
- Production client/server build passed, with existing tooling and bundle-size advisories.
- All 20 focused browser checks passed, using intercepted API fixtures; no live business data changed.
- App typecheck reports only the same four pre-existing errors in AddEntry, AdminUsers and DesignUserDashboard. Public-information code adds no type errors.
- Only the shared public-information component, its scoped stylesheet, browser coverage and this spec changed. Routes, authentication, dashboards and landing animations remain untouched.

## Suggested Review Order

- Reuse the official logo and centralize the shared navigation and document layout.
  [legal.tsx:26](../../src/pages/landing/legal.tsx#L26)

- Keep management-platform copy and existing policy/access intent together.
  [legal.tsx:94](../../src/pages/landing/legal.tsx#L94)

- Use existing theme tokens for aligned surfaces and readable typography.
  [legal.css:1](../../src/pages/landing/legal.css#L1)

- Stack content and retain navigation on narrow screens.
  [legal.css:76](../../src/pages/landing/legal.css#L76)

- Verify actual SVG identity, saved colors, alignment and public navigation.
  [public-information.pw.ts:32](../../e2e/public-information.pw.ts#L32)
