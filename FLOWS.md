# Trial pricing-card change: flow inventory

## Page-order format and pricing layout
- Desktop grid: Free Trial + Pay by the Page, then Individual + Team; mobile follows the same reading order.
- PDF and Word DOCX inputs, one selected PDF or Word output, same source-page price.
- Word input is locally selected, then explicitly submitted to a restricted, temporary layout converter for a page count. No payment or remediation occurs at quote time.
- Preserve format on idempotent retry, checkout return and download. Pre-existing orders default to PDF.

## Pay by the Page
- Preserve Free Trial, Individual and Team checkout and existing Docs processing.
- Signed-out PDF quote, explicit account sign-in, trial offsets and final one-time total.
- Server verifies page count and owns order, credits, payment authorization and download.
- Recover incomplete orders after redirect/restart. Capture only when output is available; cancel holds and restore reserved credits on failure. No subscription fulfillment.

## November 12 PDF duplicate-reference repair
- Production admin identifies The-Parent-Post-October-2026.pdf failing with duplicate image reference.
- Repeated model references to one extractor ID must not abort or duplicate that source occurrence.
- Distinct extractor IDs, including identical logos placed twice, must all remain present.
- Preserve verified source captions without printing generated alt descriptions or creating blank figures.
- Unknown IDs, corrupt source inventory, missing source files and changed image pixels still fail closed.
- Test standard renderer and shared large-document renderer without live uploads or billing changes.
- Exact original PDF rerun remains outstanding unless supplied; do not claim it passed.

## Simplify signed-out header actions
- Home and interior headers: signed-out users see a white Free Trial button and outlined Log in on desktop and mobile; no header Get Started.
- Free Trial opens /pricing?trial=1 without activating an account or trial. Page-level Get Started and pricing options remain untouched.
- Keep 15px bold short labels, original logo/header heights and signed-in Dashboard/profile.
- Check desktop 1440px, breakpoint 1439px and mobile 375px/320px for clipping.
- Exercise mobile CTA navigation and menu closing, desktop login navigation, and mocked sign-in/sign-out.
- Verify pricing cards and existing checker/tools/simulator navigation. No production payment/upload processing is in scope.

## October 29 cleaner header preview
- Shorten shared navigation only; keep URLs and full page headings unchanged.
- Use 15px bold title-case labels and a restrained outlined Log in link.
- Signed-in state shows Dashboard and profile; signed-out state shows Free Trial and Log in.
- Latest correction: remove redundant header Get Started, retain page-level plan choices and make Free Trial white.
- Preserve existing logo sizes, header heights, themes and responsive breakpoints.
- Check home and interior headers, signed-in/out, all nav routes, mobile menu close and no overflow.
- Preview only until production deployment is approved.

## October 29 output-selector alignment
- Change only the Large document output selector, not Standard or processing.
- Match Standard's legend, compact radio buttons, icons, selected border and guidance.
- PDF is selected initially; mouse and keyboard can select Word and back.
- Busy state disables the radio group. Consent is still required before starting.
- Check mobile and desktop, invalid uploads, mode switching and saved-result controls.
- Preview is separate from production; ask before deploying this UI-only change.

## Large-document credit integration
- Authenticate every large-document request; never accept a client-supplied owner.
- Require explicit longer-processing consent and 51–400 actual PDF source pages.
- Verify all source-page credits before AI starts; debit monthly first, then top-ups.
- Duplicate upload, refresh and charged pause/resume do not charge again.
- Failed/abandoned jobs receive idempotent refunds. Refunded retries reserve anew.
- Ambiguous external credit responses stop new spending until receipt verification.
- Cross-account read, download, pause, resume and delete return not found.
- Restart recovers source and checkpoints; zero-credit users can fetch paid results.
- Report large documents once under existing document usage, without counting refunds.
- Missing worker configuration disables only Large Docs, never the other tools.
- Local mocks/offline assembly are not fresh production AI/accessibility validation.

## Large-document explicit opt-in
- Standard remains the default; existing processing handlers remain unchanged.
- Optional size selector reads "Standard (up to 50 pages)" and "Large document (over 50 pages)".
- Selecting Large reveals longer-processing guidance and a required acknowledgment.
- Starting a fresh job requires file, output selection and acknowledgment; file replacement clears acknowledgment.
- Previously accepted saved jobs remain downloadable/resumable without re-upload or acknowledgment.
- Switching modes preserves selected files and results; switching is disabled during active work.
- Production feature flag remains off pending authenticated worker/billing integration and deployment approval.
- Preview must clearly distinguish functional large-document tests from disabled standard processing.

## Large-document isolated test version
- Live site and main branch remain unchanged. This branch starts from c72ecc97.
- Upload one PDF (test ceiling: 400 pages, 25 MB), select PDF or Word, receive one file.
- Keep the current brand, simple output selector and percentage progress bar.
- Reuse production extraction, image normalization and a versioned copy of its PDF renderer.
- Assemble semantic content BEFORE the final render, rather than concatenate tagged PDFs.
- Persist page responses and completed sections; resume without rerunning completed AI pages.
- Pause, resume, recover after refresh/restart, retry failures, and clear test files.
- Preview uses a separate filesystem store, no production accounts/database/credits.
- The original prototype was unconnected to production. The current candidate adds
  authenticated ownership and credit rules behind disabled flags; live deployment still
  requires runtime verification and separate approval.
- Both actual AI and deterministic workflow tests must be identified accurately.
- Test 374-page catalog assembly in both formats; bounded actual-AI sample separately.
- Test invalid/encrypted/oversized inputs, owner isolation, duplicate submit, recovery, expiry,
  combined headings, cross-page anchors, image colors, alt text, and single-download behavior.
- Inspect desktop/mobile/short viewport, errors, progress and download states in browser.

## October 28 PDF image-fidelity fix
- No UI, account, pricing, credit-allocation or database schema changes.
- Public homepage, pricing, free checker, simulator and tool information remain reachable.
- PDF vision path: retain large cover photographs alongside smaller images.
- Interpret DeviceN/Separation, ICC and Decode color semantics before HTML embedding.
- Preserve real inline images, repeated placements, source proportions and displayed size.
- Vector figures: source screenshot crop when a valid bounding box is supplied.
- Unknown IDs/bad crops/corrupt image files: fail rather than insert a transparent pixel.
- Model-omitted raster images: restore pixels and mark alt text/reading order for review.
- Verify final PDF image pixels and occurrence counts, not just tags or resource existence.
- Test original SCC pages 1–15 plus synthetic color/mask/scan/corruption fixtures.
- Run actual isolated job routes with mocked AI/auth: PDF, Word, refunds, retrieval and ownership.
- These are local pipeline/regression checks, not a live AI run or screen-reader certification.
- User approval required before production deployment. No production Credits used.

## October 27 optional-trial revision
- Get Started leads to pricing without activating a trial; Free Trial is separate.
- Pricing shows matching Free Trial / Individual / Team cards; FAQ unchanged.
- Signup/login from a trial CTA returns to pricing, not a separate landing page.
- Activation remains explicit and requires consent; merely viewing plans grants nothing.
- All trial states (eligible, active, expired, exhausted, unverified, error,
  ineligible) render inside the card. Existing accounts cannot restart a trial.
- Legacy /free-trial links redirect to /pricing?trial=1.
- Desktop and mobile headers retain Free Trial and Log in for guests; Get Started remains only at page level.
- Keep backend allocation, expiry, credit reservation/refunds and paid checkout unchanged.
- Review at 1440/1280/1024/375/320px; exercise paid and trial paths independently.

## Embedded-preview recovery
- Start directly on pricing regardless of the viewer's URL or fragment.
- Load from a sandboxed srcdoc frame with no same-origin permission.
- Keep navigation in memory; do not call browser history from preview navigation.
- Use external JavaScript/CSS to avoid corrupting embedded document HTML literals.
- Exercise account preview, consent, activation, dashboard, home and mobile menu.
- Production routing, authentication, billing and deployment remain unchanged.

Baseline: main commit e11ac661. Live homepage and pricing reviewed in the preceding rollout.
Authenticated production flows require a designated test account and are not implied
by mocked local checks. Do not run production purchases or processing without approval.

## Shared navigation
- Home uses HomeHeader; interior pages use SiteHeader.
- Desktop and mobile: checker, Remedy Tools, simulator, pricing, login/account remain.
- Current header: white Free Trial opens trial pricing; page-level Get Started opens normal pricing.
- Test 1440, 1280, 375px and keyboard; no horizontal clipping.

## Trial entry
- Pricing: show a matching 14-day / 30-Credit / no-card plan alongside paid cards.
- Keep the existing pricing FAQ, credit explanation, fonts and hero unchanged.
- Signed out: offer says 14 days, 30 Credits, no card; trial signup/login return to pricing.
- Eligible verified account: explicit activation grants once and shows end date/balance.
- Unverified, existing paid, existing legacy trial, duplicate email, service failure:
  show clear feedback, never grant or charge.
- Repeat/concurrent activation: same original grant and clock.

## Tools and dashboard
- New trial can enter all four existing tool tabs using existing metering.
- Expired/exhausted trial cannot start new work; dashboard shows expiry and upgrade.
- Expired/exhausted trial retains the Tools view and document-result retrieval;
  refocusing the window must not discard a job that used the final Credit.
- Accepted jobs/refunds retain their original Credit source.
- Existing paid and legacy-trial entitlements unchanged.

## Free tools and unrelated pages
- Checker and simulator load without trial, signup, or card.
- Pricing, Remedy Tools, contact, guides, login, signup remain reachable.
- Existing paid checkout handlers, invoice flow, and authentication defaults unchanged
  except explicit trial-return links.

## Backend checks
- Isolated SQLite/Express tests: 30 once, exact 14 days, identity verification,
  one grant per email/account, expiry, concurrent debit, failure refund, paid precedence,
  no monthly refill, reopen persistence, and legacy preservation.
- Mock identity/provider tests are not live Clerk/Stripe or output-accessibility tests.
