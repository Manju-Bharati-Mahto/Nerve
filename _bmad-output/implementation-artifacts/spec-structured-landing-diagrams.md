---
title: Wider landing ratio and structured Nerve diagrams
status: done
baseline_commit: 951e8e5
type: feature
context:
  - ../project-context.md
---

## Intent

The user requests a wider page ratio with less side spacing and clearer structure in both the hero animation and the diagram beside 'Keep your operations connected'. Make the graphics understandable through stable grouping, visible relationships and Nerve-specific keywords. Preserve the connected pinned walkthrough, its persistent animation clock, mobile navigation, global motion controls, access routes and all application functionality.

## Scope

The black edge-to-edge background remains. Reduce internal content gutters and increase the maximum content width, rather than adding an outer frame. Keep existing hero and workflow copy intact except for supporting diagram headings/labels grounded in the product. Do not change APIs, providers, operational pages, data, dependencies or authentication. Preserve unrelated dirty media credits and previous Hope CSS. Save locally without publishing.

## Design

Use a broader landscape composition. On desktop, allocate more horizontal space to the diagram and give it a coherent frame, a readable view title and a concise supporting legend. Improve visual hierarchy so diagram labels, connectors and the main Nerve object read as one system. The animation should communicate team workflows rather than isolated moving objects.

In the hero, retain the globe/orbit/layered-stack sequence, but place it in an always-readable connected workspace diagram. Anchor the six actual departments in stable labeled cards: Branding (inventory/requests), Design (briefs/reviews), Outreach (campaigns/publishing), Media (shoots/deliverables), SMC (coverage/submissions), and Content (knowledge/reports). Use routed connectors and a restrained active-flow indicator. Keep the central shape visible, scaled appropriately and separated from the labels. The initial globe must no longer leave an almost empty animation area.

In the pinned operations panel, keep one SVG and one elapsed-time clock. Build distinct structured states: Workspace connects reporting, projects, approvals, KRAs, roles and calendar; Knowledge connects documents, inventory and requests into shared information; Insights presents abstract reporting/campaign/dashboard/export relationships without invented live figures; Ask AI connects questions and knowledge with answers. Use a common diagram frame and meaningful labels. Interpolation between states must preserve clear relationships and avoid overlapping labels. Labels should stay anchored rather than drifting unpredictably.

Readability takes priority over decorative detail. Keep body copy at its current readable size, use stronger type hierarchy in the diagram frame, and ensure important names fit their cards. Avoid fabricated statistics or unsupported automation claims. Support paused/reduced motion and retain responsive manual navigation on smaller/shorter screens.

## Tasks & Acceptance

- [x] `operations-landing.css`: wider content width, smaller responsive gutters, balanced hero/pinned-panel proportions and diagram framing.
- [x] `OperationsScene.tsx`: stable card/connector hierarchy, meaningful Nerve labels and structured hero/workflow geometry while retaining lifecycle behavior.
- [x] `Landing.tsx` and `ConnectedOperations.tsx`: supporting diagram view titles/legends and improved composition without changing navigation or copy behavior.
- [x] `e2e/landing-motion.pw.ts`: meaningful label/layout regressions plus existing continuity, motion and access tests.
- [x] Inspect desktop and mobile frames, run build/scoped lint/browser tests and record results.

Given a desktop visitor, when the page opens, then content uses a wider proportion of the screen with smaller side margins and no horizontal overflow. Given any hero phase, then stable department labels and relationships remain visible around the central animated Nerve concept. Given a selected operations state, then its frame title, copy and diagram keywords describe the same actual Nerve workflow. Given native scrolling, then the persistent diagram and pinned story remain connected. Given pause/reduced motion, then diagrams stop without hiding selected information. Given 320–1920px widths and short-height views, then labels and content remain contained, navigable and readable.

## Verification

Use production client/server build, scoped ESLint and focused Playwright regressions. Inspect hero phases and all four workflow states at desktop sizes, then mobile/short-height layouts. Validate reduced gutters, diagram keyword visibility, SVG continuity and lack of overflow. Report existing unrelated TypeScript diagnostics separately. Parallel review was unavailable in the previous turn due to execution quota; complete focused direct source/behavior review if it remains unavailable.

## Review and results

The content width now reaches 1760px with responsive gutters of roughly 3–4% on common desktop widths, replacing the previous 1190px cap. At 1440px, side spacing is approximately 43px; at 1920px it is 80px. Hero and operations compositions allocate more room to the diagram and use consistent framed view titles and legends.

The hero retains its phased animation but keeps all six department cards and routed connectors visible. Workspace uses stable reporting/project/approval/KRA/role/calendar nodes. Knowledge groups documents, frame inventory, requests and shared knowledge. Insights uses illustrative columns linked to reporting, campaigns, dashboards and exports, with no invented live metrics. Ask AI connects questions, knowledge, answers and role access. One annotation layer sits outside the blended geometry so changing states cannot overlap keyword labels. Frame labels stay readable while diagrams interpolate. Department transitions, public access links and the final brand finish are unchanged.

Passed: production client/server build, scoped ESLint, whitespace checks and all fourteen focused Playwright regressions in 22.6 seconds. Run `npm run build` then `npx playwright test e2e/landing-motion.pw.ts`. New checks verify reduced desktop gutters, visible department cards and the correct keywords for each operations view without card overlap. Existing checks still pass for SVG identity, pinned story continuity, native navigation, pause/reduced motion, mobile/manual fallback, department changes and the closing brand reveal.

Direct source and visual review checked both diagram structures, interpolation label handling, routed connector bounds, paused states and actual product wording. Desktop screenshots were inspected for the hero and each of the four operations views. Responsive probes covered 320–1920px widths plus 900×680, 761×680 and 844×390; pinned content remains inside its viewport and no horizontal overflow or browser runtime errors was observed. No fresh independent-agent review was run after the earlier execution-quota failures.

Full application TypeScript still reports only the four previously documented errors in unchanged AddEntry, AdminUsers and DesignUserDashboard pages. The production build succeeds with its existing large-bundle advisory. No backend, authentication, data, provider or package file changed. Unrelated media-credit and previous Hope CSS edits remain outside this change.

## Suggested Review Order

- Review wider proportions and the shared diagram frame.
  [operations-landing.css:28](../../src/pages/landing/operations-landing.css#L28)

- Start with fixed department cards, connectors and the phased hero.
  [OperationsScene.tsx:119](../../src/pages/landing/OperationsScene.tsx#L119)

- Follow the structured workflow views and isolated annotation layer.
  [OperationsScene.tsx:217](../../src/pages/landing/OperationsScene.tsx#L217)

- Check view headings while retaining one persistent animation.
  [ConnectedOperations.tsx:17](../../src/pages/landing/ConnectedOperations.tsx#L17)

- Inspect keyword, gutter and label-overlap regressions.
  [landing-motion.pw.ts:261](../../e2e/landing-motion.pw.ts#L261)

