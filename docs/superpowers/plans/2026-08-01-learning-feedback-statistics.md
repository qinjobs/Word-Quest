# Learning Feedback Statistics Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend `UI-18 本关结算` with the 24-field learning report approved in the design spec, using real local result derivation and clearly labeled deterministic Mock metadata.

**Architecture:** Add one pure `learningReport.ts` derivation module beside the existing feedback metrics, then render its immutable result in `Prototype.tsx`. Preserve the protected mobile runtime and current Word Quest visual system; CSS only styles app-owned report sections, and browser tests verify values, accessibility, scroll reachability, and both device widths.

**Tech Stack:** React 19, TypeScript 7, Vitest, Playwright project tests, Radix UI icons, Vite 8, existing Product Design mobile runtime.

---

## File map

- Create `frontend-demo/src/demo/learningReport.ts`: pure report calculations, mastery mapping, progress, today total, and deterministic coach comment.
- Create `frontend-demo/src/demo/learningReport.test.ts`: unit coverage for formulas, boundaries, zero states, and cohort isolation.
- Modify `frontend-demo/src/Prototype.tsx`: deterministic report metadata, overview markup, mastery list, coach comment, and 24 stable test IDs.
- Modify `frontend-demo/src/prototype.css`: app-owned report layout, typography, state colors, and responsive behavior.
- Modify `frontend-demo/tests/word-quest-interactions.spec.ts`: direct-review and real mixed-answer report assertions.
- Modify `frontend-demo/tests/responsive.spec.ts`: iPhone and Pixel report geometry, scrolling, and accessibility gates.
- Modify `frontend-demo/design-qa.md`: source/implementation evidence, comparison history, and final result.

### Task 1: Pure learning-report derivation

**Files:**
- Create: `frontend-demo/src/demo/learningReport.test.ts`
- Create: `frontend-demo/src/demo/learningReport.ts`
- Reuse: `frontend-demo/src/demo/feedbackMetrics.ts`
- Reuse: `frontend-demo/src/demo/types.ts`

- [ ] **Step 1: Write the failing unit tests**

Create `frontend-demo/src/demo/learningReport.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { calculateLearningReportMetrics } from './learningReport';
import type { Grade, ScoreResult } from './types';

const score = (grade: Grade): ScoreResult => ({
  grade,
  confidence: 1,
  matched: [],
  missing: [],
  feedback: grade,
});

describe('calculateLearningReportMetrics', () => {
  it('derives cohort totals, today total, mastery distribution, and progress', () => {
    const metrics = calculateLearningReportMetrics({
      n1: score('correct'),
      n2: score('partial'),
      n3: score('wrong'),
      r1: score('revealed'),
      r2: score('correct'),
    }, ['n1', 'n2', 'n3'], ['r1', 'r2'], 10);

    expect(metrics.newWords).toEqual({ learned: 3, forgotten: 1, forgottenRate: 33 });
    expect(metrics.reviewWords).toEqual({ learned: 2, forgotten: 1, forgottenRate: 50 });
    expect(metrics.todayRecognized).toBe(5);
    expect(metrics.mastery).toEqual({ green: 2, yellow: 1, red: 2 });
    expect(metrics.completed).toBe(5);
    expect(metrics.roundProgress).toBe(50);
    expect(metrics.coreHitRate).toBe(40);
  });

  it('returns stable zero metrics without NaN', () => {
    const metrics = calculateLearningReportMetrics({}, ['n1'], ['r1'], 0);

    expect(metrics.todayRecognized).toBe(0);
    expect(metrics.mastery).toEqual({ green: 0, yellow: 0, red: 0 });
    expect(metrics.roundProgress).toBe(0);
    expect(metrics.coreHitRate).toBe(0);
    expect(metrics.coachComment).toContain('完成作答');
  });

  it.each([
    [{ a: score('correct'), b: score('correct') }, '掌握扎实'],
    [{ a: score('correct'), b: score('wrong') }, '整体状态良好'],
    [{ a: score('wrong'), b: score('revealed'), c: score('wrong') }, '重点巩固'],
  ] as const)('selects the expected coach-comment band', (results, expected) => {
    const metrics = calculateLearningReportMetrics(results, Object.keys(results), [], Object.keys(results).length);
    expect(metrics.coachComment).toContain(expected);
  });

  it('ignores results outside the supplied cohorts', () => {
    const metrics = calculateLearningReportMetrics({
      included: score('correct'),
      ignored: score('wrong'),
    }, ['included'], [], 10);

    expect(metrics.completed).toBe(1);
    expect(metrics.mastery).toEqual({ green: 1, yellow: 0, red: 0 });
  });
});
```

- [ ] **Step 2: Run the focused test and verify RED**

Run:

```bash
cd frontend-demo
npx vitest run src/demo/learningReport.test.ts
```

Expected: FAIL because `./learningReport` does not exist.

- [ ] **Step 3: Implement the minimal pure module**

Create `frontend-demo/src/demo/learningReport.ts`:

```ts
import { calculateLearningFeedbackMetrics, type LearningFeedbackMetrics } from './feedbackMetrics';
import type { Grade, ScoreResult } from './types';

export interface MasteryDistribution {
  green: number;
  yellow: number;
  red: number;
}

export interface LearningReportMetrics {
  newWords: LearningFeedbackMetrics;
  reviewWords: LearningFeedbackMetrics;
  todayRecognized: number;
  mastery: MasteryDistribution;
  completed: number;
  roundProgress: number;
  coreHitRate: number;
  coachComment: string;
}

const assertNever = (value: never): never => {
  throw new Error(`Unsupported grade: ${String(value)}`);
};

function addGrade(mastery: MasteryDistribution, grade: Grade): void {
  switch (grade) {
    case 'correct': mastery.green += 1; return;
    case 'partial': mastery.yellow += 1; return;
    case 'wrong':
    case 'revealed': mastery.red += 1; return;
    default: assertNever(grade);
  }
}

function createCoachComment(completed: number, red: number, coreHitRate: number): string {
  if (completed === 0) return '完成作答后，这里会生成本关学习建议。';
  if (red === 0 && coreHitRate >= 90) return '掌握扎实，建议继续下一关。';
  if (red <= 2) return '整体状态良好，先复习红色词再继续。';
  return '已完成本关，建议重点巩固红色词和黄色词。';
}

export function calculateLearningReportMetrics(
  results: Readonly<Partial<Record<string, ScoreResult>>>,
  newWordIds: readonly string[],
  reviewWordIds: readonly string[],
  roundTotal: number,
): LearningReportMetrics {
  const newWords = calculateLearningFeedbackMetrics(results, newWordIds);
  const reviewWords = calculateLearningFeedbackMetrics(results, reviewWordIds);
  const includedIds = new Set([...newWordIds, ...reviewWordIds]);
  const included = Object.entries(results)
    .filter(([wordId, result]) => includedIds.has(wordId) && result !== undefined)
    .map(([, result]) => result as ScoreResult);
  const mastery: MasteryDistribution = { green: 0, yellow: 0, red: 0 };
  included.forEach(({ grade }) => addGrade(mastery, grade));
  const completed = included.length;
  const safeRoundTotal = Number.isFinite(roundTotal) && roundTotal > 0 ? roundTotal : 0;
  const roundProgress = safeRoundTotal === 0 ? 0 : Math.round((completed / safeRoundTotal) * 100);
  const coreHitRate = completed === 0 ? 0 : Math.round((mastery.green / completed) * 100);

  return {
    newWords,
    reviewWords,
    todayRecognized: newWords.learned + reviewWords.learned,
    mastery,
    completed,
    roundProgress,
    coreHitRate,
    coachComment: createCoachComment(completed, mastery.red, coreHitRate),
  };
}
```

- [ ] **Step 4: Run focused and full unit tests and verify GREEN**

Run:

```bash
cd frontend-demo
npx vitest run src/demo/learningReport.test.ts
npm run test:unit
```

Expected: new file passes and all unit tests pass.

- [ ] **Step 5: Commit the calculation layer**

```bash
git add frontend-demo/src/demo/learningReport.ts frontend-demo/src/demo/learningReport.test.ts
git commit -m "feat: derive learning report statistics"
```

### Task 2: Render all 24 report fields in UI-18

**Files:**
- Modify: `frontend-demo/tests/word-quest-interactions.spec.ts`
- Modify: `frontend-demo/src/Prototype.tsx`

- [ ] **Step 1: Add failing browser assertions for the direct review fixture**

Extend the existing `review feedback fixtures override business feedback without mutating results` test after its current UI-18 assertions:

```ts
await expect(page.getByTestId('report-date')).toHaveText('2026-08-01');
await expect(page.getByTestId('report-student-name')).toHaveText('学习者');
await expect(page.getByTestId('report-grade-band')).toHaveText('未设置');
await expect(page.getByTestId('report-session-window')).toHaveText('19:00–19:12');
await expect(page.getByTestId('report-study-duration')).toHaveText('12 分钟');
await expect(page.getByTestId('report-purchased-hours')).toHaveText('30 小时');
await expect(page.getByTestId('report-remaining-hours')).toHaveText('29.8 小时');
await expect(page.getByTestId('report-vocabulary-name')).toHaveText('中小学核心种子词汇');
await expect(page.getByTestId('report-course-name')).toHaveText('Word Quest 核心词汇闯关');
await expect(page.getByTestId('report-round-label')).toHaveText('第 1 轮');
await expect(page.getByTestId('report-library-total')).toHaveText('500');
await expect(page.getByTestId('report-round-total')).toHaveText('10');
await expect(page.getByTestId('report-round-progress')).toHaveText('100%');
await expect(page.getByTestId('report-today-recognized')).toHaveText('10');
await expect(page.getByTestId('report-mastery-green')).toHaveText('10');
await expect(page.getByTestId('report-mastery-yellow')).toHaveText('0');
await expect(page.getByTestId('report-mastery-red')).toHaveText('0');
await expect(page.getByTestId('report-coach-comment')).toContainText('掌握扎实');
await expect(page.getByText('本地 Mock 演示数据')).toBeVisible();
```

- [ ] **Step 2: Add failing mixed-result assertions**

Extend `mixed real answers calculate new and review feedback from completed word ids`:

```ts
await expect(page.getByTestId('report-today-recognized')).toHaveText('10');
await expect(page.getByTestId('report-mastery-green')).toHaveText('7');
await expect(page.getByTestId('report-mastery-yellow')).toHaveText('1');
await expect(page.getByTestId('report-mastery-red')).toHaveText('2');
await expect(page.getByTestId('report-round-progress')).toHaveText('100%');
await expect(page.getByTestId('report-coach-comment')).toContainText('整体状态良好');
```

- [ ] **Step 3: Run the focused browser tests and verify RED**

Run:

```bash
cd frontend-demo
npx playwright test tests/word-quest-interactions.spec.ts --grep "review feedback fixtures|mixed real answers"
```

Expected: FAIL because the `report-*` elements do not exist.

- [ ] **Step 4: Add deterministic metadata and report markup**

In `frontend-demo/src/Prototype.tsx`, import `calculateLearningReportMetrics` and define:

```ts
const LEARNING_REPORT_DEMO = {
  date: '2026-08-01',
  studentName: '学习者',
  sessionWindow: '19:00–19:12',
  studyDuration: '12 分钟',
  purchasedHours: '30 小时',
  remainingHours: '29.8 小时',
  vocabularyName: '中小学核心种子词汇',
  courseName: 'Word Quest 核心词汇闯关',
  roundLabel: '第 1 轮',
  libraryTotal: 500,
  roundTotal: 10,
} as const;
```

Inside the `UI-18` branch, replace the inline `learningFeedback` calculation with `reportMetrics`, preserving the existing review fixture:

```ts
const reportResults = reviewFixture
  ? Object.fromEntries(CHALLENGE_WORDS.slice(0, 10).map((word) => [word.id, {
      grade: 'correct' as const,
      confidence: 1,
      matched: [],
      missing: [],
      feedback: '评审样例',
    }]))
  : state.results;
const reportMetrics = calculateLearningReportMetrics(
  reportResults,
  NEW_LEARNING_WORD_IDS,
  REVIEW_WORD_IDS,
  LEARNING_REPORT_DEMO.roundTotal,
);
```

Render these app-owned sections between the existing result list and completion button:

```tsx
<section className="learning-report-panel" aria-labelledby="learning-report-title">
  <div className="learning-feedback-heading">
    <span><ClockIcon /></span>
    <div>
      <h2 id="learning-report-title">学习概况</h2>
      <p>本地 Mock 演示数据 · 不连接账号、课时或后端报表</p>
    </div>
  </div>
  <dl className="report-meta-grid">
    <div><dt>日期</dt><dd data-testid="report-date">{LEARNING_REPORT_DEMO.date}</dd></div>
    <div><dt>姓名</dt><dd data-testid="report-student-name">{LEARNING_REPORT_DEMO.studentName}</dd></div>
    <div><dt>年级/学段</dt><dd data-testid="report-grade-band">{state.gradeBand ?? '未设置'}</dd></div>
    <div><dt>学习时段</dt><dd data-testid="report-session-window">{LEARNING_REPORT_DEMO.sessionWindow}</dd></div>
    <div><dt>本次学习时长</dt><dd data-testid="report-study-duration">{LEARNING_REPORT_DEMO.studyDuration}</dd></div>
    <div><dt>已购课时</dt><dd data-testid="report-purchased-hours">{LEARNING_REPORT_DEMO.purchasedHours}</dd></div>
    <div><dt>剩余课时</dt><dd data-testid="report-remaining-hours">{LEARNING_REPORT_DEMO.remainingHours}</dd></div>
    <div className="report-wide"><dt>所学词库</dt><dd data-testid="report-vocabulary-name">{LEARNING_REPORT_DEMO.vocabularyName}</dd></div>
    <div className="report-wide"><dt>课程名称</dt><dd data-testid="report-course-name">{LEARNING_REPORT_DEMO.courseName}</dd></div>
    <div><dt>当前轮次</dt><dd data-testid="report-round-label">{LEARNING_REPORT_DEMO.roundLabel}</dd></div>
    <div><dt>词库总数</dt><dd data-testid="report-library-total">{LEARNING_REPORT_DEMO.libraryTotal}</dd></div>
    <div><dt>本轮总数</dt><dd data-testid="report-round-total">{LEARNING_REPORT_DEMO.roundTotal}</dd></div>
    <div><dt>学习进度</dt><dd data-testid="report-round-progress">{reportMetrics.roundProgress}%</dd></div>
  </dl>
</section>

<section className="learning-feedback-panel" aria-labelledby="learning-feedback-title">
  <div className="learning-feedback-heading">
    <span><BarChartIcon /></span>
    <div><h2 id="learning-feedback-title">新学与复习反馈</h2><p>Wrong / 不会计入遗忘，Partial 不计入。</p></div>
  </div>
  <div className="report-today-total">
    <small>今日识记词汇</small>
    <strong data-testid="report-today-recognized">{reportMetrics.todayRecognized}</strong>
  </div>
  <div className="feedback-cohort-grid">
    <FeedbackCohortCard kind="新学" metrics={reportMetrics.newWords} testIdPrefix="feedback-new" icon={<ReaderIcon />} learnedLabel="新学已完成词数" />
    <FeedbackCohortCard kind="复习" metrics={reportMetrics.reviewWords} testIdPrefix="feedback-review" icon={<ReloadIcon />} learnedLabel="复习已完成词数" />
  </div>
</section>

<section className="mastery-report-panel" aria-labelledby="mastery-report-title">
  <div className="learning-feedback-heading">
    <span><CheckCircledIcon /></span>
    <div><h2 id="mastery-report-title">本轮掌握分布</h2><p>绿色已掌握 · 黄色部分掌握 · 红色需复习</p></div>
  </div>
  <div className="mastery-list">
    <div className="is-green"><span>绿色词汇</span><strong data-testid="report-mastery-green">{reportMetrics.mastery.green}</strong></div>
    <div className="is-yellow"><span>黄色词汇</span><strong data-testid="report-mastery-yellow">{reportMetrics.mastery.yellow}</strong></div>
    <div className="is-red"><span>红色词汇</span><strong data-testid="report-mastery-red">{reportMetrics.mastery.red}</strong></div>
  </div>
  <div className="coach-comment">
    <small>教练评语 · 本地规则</small>
    <p data-testid="report-coach-comment">{reportMetrics.coachComment}</p>
  </div>
</section>
```

- [ ] **Step 5: Run focused browser tests and verify functional GREEN**

Run:

```bash
cd frontend-demo
npx playwright test tests/word-quest-interactions.spec.ts --grep "review feedback fixtures|mixed real answers"
```

Expected: both focused tests pass; visual styling is intentionally deferred to Task 3.

- [ ] **Step 6: Commit the functional report UI**

```bash
git add frontend-demo/src/Prototype.tsx frontend-demo/tests/word-quest-interactions.spec.ts
git commit -m "feat: show learning report statistics"
```

### Task 3: Style the report and protect mobile readability

**Files:**
- Modify: `frontend-demo/tests/responsive.spec.ts`
- Modify: `frontend-demo/src/prototype.css`

- [ ] **Step 1: Add failing responsive and readability assertions**

Inside the existing per-device feedback test, after opening UI-18, add:

```ts
await expect(page.getByRole('region', { name: '学习概况' })).toBeVisible();
await expect(page.getByRole('region', { name: '本轮掌握分布' })).toBeVisible();
const reportGeometry = await page.locator('.learning-report-panel').evaluate((element) => ({
  display: getComputedStyle(element).display,
  width: Math.round(element.getBoundingClientRect().width),
  scrollWidth: element.scrollWidth,
  clientWidth: element.clientWidth,
}));
expect(reportGeometry.display).toBe('grid');
expect(reportGeometry.scrollWidth).toBe(reportGeometry.clientWidth);
expect(reportGeometry.width).toBeLessThanOrEqual(device.width - 32);
```

Add a separate readability test:

```ts
test('learning report labels remain readable and do not rely on color alone', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-18');
  await expect(page.getByText('绿色词汇')).toBeVisible();
  await expect(page.getByText('黄色词汇')).toBeVisible();
  await expect(page.getByText('红色词汇')).toBeVisible();
  const sizes = await page.locator('.report-meta-grid dt, .mastery-list span, .coach-comment small')
    .evaluateAll((elements) => elements.map((element) => Number.parseFloat(getComputedStyle(element).fontSize)));
  expect(sizes.length).toBeGreaterThan(0);
  for (const size of sizes) expect(size).toBeGreaterThanOrEqual(11);
});
```

- [ ] **Step 2: Run responsive tests and verify RED**

Run:

```bash
cd frontend-demo
npx playwright test tests/responsive.spec.ts --grep "feedback screens|learning report labels"
```

Expected: FAIL because the new report selectors do not yet have the required layout and typography.

- [ ] **Step 3: Add restrained report CSS**

Add to `frontend-demo/src/prototype.css` next to the existing feedback styles:

```css
.learning-report-panel,
.mastery-report-panel {
  display: grid;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: #fff;
  text-align: left;
}

.report-meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin: 0;
  border-top: 1px solid #e3eee8;
}

.report-meta-grid > div {
  min-width: 0;
  padding: 10px 8px;
  border-bottom: 1px solid #e3eee8;
}

.report-meta-grid > div:nth-child(odd):not(.report-wide) {
  border-right: 1px solid #e3eee8;
}

.report-meta-grid .report-wide {
  grid-column: 1 / -1;
}

.report-meta-grid dt,
.mastery-list span,
.coach-comment small,
.report-today-total small {
  color: #45665d;
  font-size: 11px;
  line-height: 1.35;
}

.report-meta-grid dd {
  overflow-wrap: anywhere;
  margin: 4px 0 0;
  color: var(--ink);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.4;
}

.report-today-total {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--green-900);
}

.report-today-total small { color: #b8ddc6; }
.report-today-total strong { color: var(--green-500); font-size: 22px; }

.mastery-list {
  display: grid;
  border-top: 1px solid #e3eee8;
}

.mastery-list > div {
  display: flex;
  min-height: 44px;
  align-items: center;
  justify-content: space-between;
  padding: 0 10px;
  border-bottom: 1px solid #e3eee8;
}

.mastery-list strong { font-size: 18px; }
.mastery-list .is-green strong { color: var(--green-700); }
.mastery-list .is-yellow strong { color: #9b6a00; }
.mastery-list .is-red strong { color: #b84e25; }

.coach-comment {
  padding: 12px;
  border-radius: 13px;
  background: #eef7f2;
}

.coach-comment p {
  margin: 5px 0 0;
  color: var(--green-900);
  font-size: 13px;
  font-weight: 700;
  line-height: 1.55;
}
```

- [ ] **Step 4: Run responsive tests and verify GREEN**

Run:

```bash
cd frontend-demo
npx playwright test tests/responsive.spec.ts --grep "feedback screens|learning report labels"
```

Expected: iPhone and Pixel report checks pass with no horizontal overflow and all labels at least 11px.

- [ ] **Step 5: Commit report styling**

```bash
git add frontend-demo/src/prototype.css frontend-demo/tests/responsive.spec.ts
git commit -m "style: refine mobile learning report"
```

### Task 4: Full regression, in-app visual QA, and evidence

**Files:**
- Modify: `frontend-demo/design-qa.md`
- Create or replace: `frontend-demo/artifacts/feedback-report-ui18.png`
- Create or replace: `frontend-demo/artifacts/feedback-report-ui18-bottom.png`
- Create: `frontend-demo/artifacts/feedback-report-comparison.png`

- [ ] **Step 1: Run protected runtime, unit, E2E, Sites, and build checks**

Run:

```bash
cd frontend-demo
npm run check:runtime
npm run test:unit
npm run test:e2e
npm run test:sites
npm run build
```

Expected: runtime integrity passes, all tests pass, and build emits `dist/client/index.html`, `dist/server/index.js`, and `dist/.openai/hosting.json`. The existing Vite chunk-size warning is non-blocking if it remains the only warning.

- [ ] **Step 2: Inspect UI-18 in the in-app Browser**

Open the running review build at `http://localhost:4173/?review=1`, navigate to `UI-18`, and verify:

```text
24 report fields render
top and bottom content are reachable by scroll
completion button is unobstructed
review navigation still works
browser console contains no new errors
```

- [ ] **Step 3: Capture normalized implementation evidence**

Capture `[data-phone-screen]` at `393 x 852` CSS pixels with device scale factor 1 into:

```text
frontend-demo/artifacts/feedback-report-ui18.png
frontend-demo/artifacts/feedback-report-ui18-bottom.png
```

Create one comparison canvas that places the supplied reference beside the implementation captures and save:

```text
frontend-demo/artifacts/feedback-report-comparison.png
```

- [ ] **Step 4: Update design QA**

Update `frontend-demo/design-qa.md` with:

```markdown
- Source visual truth: `/var/folders/0_/lr959gyj0854k0qtsjf71str0000gn/T/codex-clipboard-1d296cf8-e6aa-43ad-bb1e-5b17ca4a5f3d.jpg`
- Implementation evidence: `artifacts/feedback-report-ui18.png`, `artifacts/feedback-report-ui18-bottom.png`
- Combined comparison: `artifacts/feedback-report-comparison.png`
- Viewport: iPhone content viewport 393 x 852 CSS px, deviceScaleFactor 1
- State: UI-18 direct-review fixture, all 10 words correct
- Primary interactions: open UI-18, scroll top-to-bottom, activate completion control, reopen review navigator
- Console: no new errors
- Comparison result: information coverage matches the source; Word Quest tokens intentionally replace the source brand and palace illustration
- final result: passed
```

If comparison reveals a P0/P1/P2 issue, record it as `blocked`, fix it, recapture at the same viewport/state, append the fix and post-fix evidence, and only then change `final result` to `passed`.

- [ ] **Step 5: Commit QA evidence**

```bash
git add frontend-demo/design-qa.md frontend-demo/artifacts/feedback-report-ui18.png frontend-demo/artifacts/feedback-report-ui18-bottom.png frontend-demo/artifacts/feedback-report-comparison.png
git commit -m "test: verify learning report design"
```

### Task 5: Publish the approved implementation

**Files:**
- Verify only: `.openai/hosting.json`
- Verify only: `frontend-demo/dist/.openai/hosting.json`

- [ ] **Step 1: Verify repository scope and history**

Run:

```bash
git status -sb
git log --oneline origin/main..HEAD
git diff --check origin/main..HEAD
```

Expected: clean worktree, only the specification, plan, metrics, report UI, tests, styling, and QA commits are ahead of `origin/main`; no whitespace errors.

- [ ] **Step 2: Push the current implementation to GitHub main**

Run:

```bash
git push origin HEAD:main
```

Expected: `https://github.com/qinjobs/Word-Quest` advances to the verified report commit.

- [ ] **Step 3: Refresh the already-authorized public review deployment**

Deploy the verified `frontend-demo` build to the existing Sites project identified by `.openai/hosting.json`, without reinitializing or replacing the Product Design project.

Expected public review URL:

```text
https://word-quest-review-20260801.qinbusi1976ai.chatgpt.site
```

- [ ] **Step 4: Verify the public review URL**

Verify the public URL returns HTTP 200 and open its `UI-18` state in the in-app Browser to confirm the 24-field report matches the local verified build.

- [ ] **Step 5: Record final remote evidence**

Run:

```bash
gh repo view qinjobs/Word-Quest --json url,defaultBranchRef --jq '{url,defaultBranch:.defaultBranchRef.name}'
git status -sb
```

Expected: repository URL is `https://github.com/qinjobs/Word-Quest`, default branch is `main`, and the local worktree is clean and aligned with `origin/main`.
