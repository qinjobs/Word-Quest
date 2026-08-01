# Word Quest Design QA

## Findings

- No actionable P0, P1, or P2 findings remain.
- [P3] The implementation uses a modern active-word expansion instead of five permanent YES/NO pairs.
  - Location: UI-09 challenge screen.
  - Evidence: the source shows one YES and one NO control beside every row; the implementation expands only the current word and exposes pronunciation, text answer, voice answer, and `不会` actions.
  - Classification: accepted product constraint, not design drift. The approved design specification replaces self-assessment with English-to-Chinese automatic evaluation while preserving the five visible words, deep-green learning surface, and clear result colors.
- [P3] The source's desktop title bar, right floating arrow, wooden plinth, and skeuomorphic button art are absent.
  - Location: UI-09 full view.
  - Evidence: `artifacts/comparison-challenge.png`.
  - Classification: accepted modernization explicitly required by the approved design specification.

## Comparison Target

- Primary source visual truth: `/Users/jobs/.codex/attachments/f016eab6-f737-42e6-ae91-dda2576bf549/image-1.png`
- Primary implementation screenshot: `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/implementation-challenge.png`
- Full-view comparison evidence: `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/comparison-challenge.png`
- Secondary feedback source: `/var/folders/0_/lr959gyj0854k0qtsjf71str0000gn/T/codex-clipboard-091ec8a2-6516-4889-b7ea-12acea5f7b3a.jpg`
- Secondary implementation evidence:
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-result-ui18.png`
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-result-ui18-bottom.png`
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-progress-ui27.png`
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-progress-ui27-bottom.png`
- Learning-report source: `/var/folders/0_/lr959gyj0854k0qtsjf71str0000gn/T/codex-clipboard-1d296cf8-e6aa-43ad-bb1e-5b17ca4a5f3d.jpg`
- Learning-report implementation evidence:
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-report-ui18.jpg`
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-report-ui18-bottom.jpg`
  - `/Users/jobs/Documents/CODEX/英文单词/frontend-demo/artifacts/feedback-report-comparison.jpg`

## Viewport and Density Normalization

- Browser: Codex in-app Browser only.
- Browser viewport: 1400 x 1200 CSS px.
- Device scale factor: 1. Browser `window.devicePixelRatio` was verified as `1` for final capture.
- `[data-phone-screen]`: verified at 393 x 852 CSS px before capture.
- Primary source pixels: 874 x 1412.
- Primary implementation pixels: 393 x 852.
- Primary normalization: the source was proportionally downscaled to 393 x 635, centered on a 393 x 852 neutral panel without cropping; the implementation remained 393 x 852. The two equal panels were placed side-by-side beneath a 40 px evidence label bar, producing a 786 x 892 comparison image.
- Secondary feedback source pixels: 1280 x 2774. It was used as a content and information-hierarchy reference, not substituted for the primary challenge visual.
- Secondary implementation screenshots: 393 x 852 each at DPR 1.
- Learning-report source pixels: 778 x 2560. It was used as the requested statistics-field and information-hierarchy reference.
- Learning-report implementation screenshots: 393 x 852 CSS px each at DPR 1. The 778 x 2560 source and the two 393 x 852 implementation states were placed into one 911 x 1704 comparison image for a single visual judgment.

## State

- Primary state: iPhone, UI-09, first page, pre-answer, five words visible, `range` active, score `0 / 10`, review navigator collapsed.
- Secondary UI-18 state: both the direct review fixture and a real completed ten-word run were checked. The real run used ten `Revealed` outcomes and produced new/review completion `5 / 5`, forgotten `5 / 5`, and forgotten rates `100% / 100%`.
- Secondary UI-27 state: cumulative local Mock example with review `236 / 10 / 4%`, new learning `40 / 0 / 0%`, today total `50`, and current-round progress `13%`.
- Learning-report direct-review state: UI-18, ten correct answers, five new words and five review words, no forgotten words, `100%` progress, green/yellow/red distribution `10 / 0 / 0`, and local-rule coach feedback.

## Required Fidelity Surfaces

### Fonts and typography

- The source's legacy sans-serif treatment is intentionally replaced by the approved system sans-serif hierarchy.
- Challenge heading, progress, word labels, phonetic text, action labels, and disclaimer retain distinct optical weights and remain readable at 393 px width.
- No actionable wrapping, truncation, cramped line height, or weight mismatch remains in UI-09, UI-18, or UI-27.

### Spacing and layout rhythm

- Five word rows are simultaneously visible in one 393 x 852 screen; the current row expands while the remaining four keep a consistent compact rhythm.
- Header, progress line, rows, action controls, safe areas, and home indicator do not overlap.
- UI-18 and UI-27 require vertical scrolling by design. Their bottom metrics and primary actions are reachable, readable, and clear the persistent bottom navigation.
- Every route now starts at scroll position zero; the shared `MobileScroll` no longer carries a previous screen's scroll position into the next screen.

### Colors and visual tokens

- Deep green background, white word surfaces, bright green active/progress accents, and orange `不会`/forgotten emphasis preserve the source's recognition cues.
- UI-18 and UI-27 use green for volume/progress and orange for forgotten metrics while keeping labels readable without color alone.
- No unintended gradient, border, shadow, or contrast drift rose to P2.

### Image quality and asset fidelity

- The primary UI is crisp at 1:1 CSS density; no scaling blur, compression halo, stretched image, or missing source asset is visible.
- The protected mobile frame, status icons, keyboard, and home-indicator assets remain template-owned and intact.
- The approved modernization removes the source's decorative plinth and skeuomorphic YES/NO assets; no emoji, handcrafted SVG, CSS drawing, or placeholder art replaces them.
- App icons use the established icon library and are consistently aligned.

### Copy and content

- UI-09 states the ten-word/two-page model, shows exactly the source's first five words, and labels all mocked capabilities as local Mock behavior.
- UI-18 explicitly states that Wrong and `不会` count as forgotten while Partial does not. Unit coverage also verifies that `revealed` counts and `partial` does not.
- The expanded UI-18 learning report exposes all 24 approved fields: identity/session metadata, vocabulary/course/round context, new/review counts and forgotten rates, today's recognized total, mastery distribution, and coach comment. Account, lesson-hour, and report values are explicitly labeled local Mock data.
- UI-27 reproduces the secondary reference metrics exactly and labels them as a local Mock cumulative example rather than real-time statistics.

## Full-view and Focused Evidence

- Full view: `artifacts/comparison-challenge.png` was opened and inspected as a single combined image after equal-panel normalization. It verifies composition, hierarchy, five-word density, deep-green palette, action affordances, and intentional removal of legacy chrome.
- Focused regions: no additional crop was required for the primary comparison because both normalized 393 x 852 panels and all five word labels/actions were readable at original display size. The more text-dense feedback states were instead inspected with dedicated top/bottom 393 x 852 screenshots for UI-18 and UI-27, which provide clearer focused evidence than a crop of the primary challenge screen.
- Learning report: `artifacts/feedback-report-comparison.jpg` was opened and inspected as one combined source/implementation image. The dedicated top and bottom 393 x 852 captures verify the header and identity fields, course/round data, new/review feedback, mastery distribution, coach comment, and final CTA. The translucent input indicator rests on the bottom-right safe-area edge and does not cover a metric or label.

## Secondary Feedback Evidence

- UI-18 top and bottom captures show the result summary, new-learning/review cards, completed counts, forgotten counts, forgotten rates, and reachable completion button without horizontal overflow.
- A full ten-word in-app Browser run using `不会` for every word confirmed that Revealed outcomes count as forgotten: both cohorts produced `5 completed / 5 forgotten / 100%`.
- The mixed-result browser test covers one Partial, one Wrong, and one Revealed on the new-learning page and expects `5 completed / 2 forgotten / 40%`; the unit metric test separately proves Partial is excluded while Revealed is included.
- UI-27 top and bottom captures show all requested reference values: `236`, `10`, `4%`, `40`, `0`, `0%`, `50`, and `13%`.
- UI-18 scroll range was 168 CSS px and UI-27 scroll range was 302 CSS px; both reached their final controls and metrics.
- The expanded learning-report UI-18 scroll range was 1102 CSS px. The final mastery block, coach comment, and completion action were reachable without horizontal overflow.

## Interaction and Console Evidence

- In-app Browser interactions checked: Mock phone login and fixed-code validation, bottom navigation, complete two-page/ten-word challenge, result settlement, custom word creation (`harbor` / `港口`), offline retry to an empty queue, review navigator, UI-18 scrolling, and UI-27 scrolling.
- Console check after the interaction run: zero app warnings and zero app errors.
- Learning-report interactions checked: direct-review UI-18 entry, full vertical scroll, completion to UI-19, and return to the review directory. Console check after the final pass: zero app warnings and zero app errors.

## Final Verification

- Mobile runtime integrity: 28 protected files passed.
- Unit tests: 7 files, 73 tests passed.
- E2E: 45 tests passed in isolated groups against the dedicated test server on port 4174.
- TypeScript: `npx tsc --noEmit` exited 0.
- Production build: 518 modules transformed and Sites output prepared. Vite reported the existing 567.41 kB minified chunk-size advisory; it is a non-blocking performance follow-up, not a functional or visual failure.
- Sites packaging tests: 4 passed, 0 failed.
- Git whitespace check: `git diff --check` exited 0.
- Excel rebuild: 4 sheets, 4 tables, 5/5/5 linked sample rows, 6 validations, 0 formula errors, and 4 readable rendered previews.

## Comparison History

### Iteration 1 - blocked

- [P2] A newly opened screen inherited the previous screen's shared scroll position.
  - Evidence: UI-18 was scrolled to `167.5`; switching to UI-27 left UI-27 at `167.5` instead of its top.
  - Impact: the new progress screen could open mid-content, hiding its heading and altering above-the-fold hierarchy.
  - Fix: added a route-change effect in `src/Prototype.tsx` that resets the app-owned `.mobile-scroll` before focusing the new screen.
  - Regression test: `navigating to another screen resets the shared mobile scroll position` first failed with `Expected: 0, Received: 161`.

### Iteration 2 - passed

- The targeted regression test passed after the implementation change.
- Post-fix in-app Browser evidence: UI-18 scroll position before switch `167.5`; UI-27 scroll position after switch `0`.
- Primary challenge comparison was regenerated after the fix at the same 1400 x 1200 / DPR 1 / 393 x 852 state and re-opened as one combined image.
- No actionable P0, P1, or P2 findings remain.

## Open Questions

- None. The visible deviations from the legacy reference are already resolved by the approved product and modernization constraints.

## Implementation Checklist

- [x] Preserve exactly five visible words on each challenge page.
- [x] Preserve deep-green/white/green-orange recognition cues.
- [x] Keep English-to-Chinese automatic evaluation instead of legacy YES/NO self-assessment.
- [x] Reset scroll position on every screen change.
- [x] Verify UI-18 dynamic feedback rules and UI-27 cumulative reference metrics.
- [x] Verify core interactions and zero app console errors in the in-app Browser.
- [x] Rebuild primary comparison evidence after the P2 fix.

## Follow-up Polish

- The accepted P3 differences are intentional and require no implementation change before handoff.

## Learning-report comparison - passed

- Fonts and typography: the compact system sans-serif remains readable at 393 px, including small labels, percentages, metadata values, and the coach comment.
- Spacing and layout rhythm: card groups have consistent 16 px outer rhythm, 10-12 px internal spacing, and no clipped field labels or values.
- Colors and visual tokens: deep green, white, mint, and orange continue the existing Word Quest language while preserving the reference's green/yellow/red mastery semantics.
- Image quality and asset fidelity: the iPhone frame, status bar, home indicator, and established icon library remain crisp at DPR 1. The source brand and palace illustration were intentionally not copied because this is a Word Quest product screen, not a source-brand clone.
- Copy and content: the approved formulas and all 24 fields are visible; mock-only values and local-rule evaluation are clearly disclosed.
- Severity result: no actionable P0, P1, or P2 findings.

final result: passed
