import { expect, test, type Page } from '@playwright/test';

function parseRgb(color: string): [number, number, number] {
  const channels = color.match(/[\d.]+/g)?.slice(0, 3).map(Number);
  if (!channels || channels.length !== 3 || channels.some((channel) => !Number.isFinite(channel))) {
    throw new Error(`Unsupported computed color: ${color}`);
  }
  return channels as [number, number, number];
}

function relativeLuminance(color: string): number {
  const [red, green, blue] = parseRgb(color).map((channel) => {
    const normalized = channel / 255;
    return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrastRatio(foreground: string, background: string): number {
  const light = Math.max(relativeLuminance(foreground), relativeLuminance(background));
  const dark = Math.min(relativeLuminance(foreground), relativeLuminance(background));
  return (light + 0.05) / (dark + 0.05);
}

async function openUi(page: Page, uiId: string) {
  const choice = page.getByRole('button', { name: new RegExp(`^${uiId}`) });
  if (!(await choice.isVisible())) {
    await page.getByRole('button', { name: '页面目录' }).click();
  }
  await choice.click();
  await expect(page.getByTestId('current-ui-id')).toHaveText(uiId);
}

async function completeOnboarding(page: Page) {
  await expect(page.getByLabel('手机号')).toBeVisible();
  await page.getByLabel('手机号').fill('13800138000');
  await page.getByRole('button', { name: '获取验证码' }).click();
  await page.getByLabel('验证码').fill('123456');
  await page.getByRole('button', { name: '验证并继续' }).click();
  await page.getByRole('radio', { name: '初中' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('radio', { name: '每天 10 词' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('radio', { name: '设备侧离线语音' }).click();
  await page.getByRole('button', { name: '完成设置' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-07');
}

async function enterChallenge(page: Page) {
  await completeOnboarding(page);
  await page.getByRole('button', { name: '开始闯关' }).click();
  await page.getByRole('button', { name: '进入本关' }).click();
}

async function answerWords(page: Page, answers: string[]) {
  for (const answer of answers) {
    await page.getByRole('button', { name: '文字作答' }).click();
    await page.getByLabel('中文词义').fill(answer);
    await page.getByRole('button', { name: '确认答案' }).click();
    await page.getByRole('button', { name: '继续' }).click();
  }
}

const CORRECT_ANSWERS = ['范围', '偏见', '预测', '福利', '大蒜', '好奇的', '旅程', '保护', '古代的', '改善'];

test('startup shows session restoration before routing within one second', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-01');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02', { timeout: 1_000 });

  await completeOnboarding(page);
  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-01');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-07', { timeout: 1_000 });
});

test('review navigator can hold UI-01 for inspection', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-01');
  await page.waitForTimeout(900);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-01');
});

test('custom word survives reload and damaged custom storage falls back safely', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-24');
  await page.getByLabel('英文单词').fill('ocean');
  await page.getByLabel('中文标准义').fill('海洋');
  await page.getByRole('button', { name: '保存单词' }).click();
  await expect(page.getByText('ocean')).toBeVisible();

  await page.reload();
  await openUi(page, 'UI-22');
  await expect(page.getByText('ocean')).toBeVisible();
  await expect(page.getByText('海洋')).toBeVisible();

  await page.evaluate(() => localStorage.setItem('word-quest-demo-custom-v1', '{broken'));
  await page.reload();
  await expect(page.getByTestId('storage-warning')).toBeVisible();
  await expect(page.getByTestId('phone-frame')).toBeVisible();
});

test('ten wrong answers produce accurate zero-hit settlement statistics', async ({ page }) => {
  await page.goto('/');
  await enterChallenge(page);
  await answerWords(page, Array.from({ length: 5 }, () => '完全无关'));
  await page.getByRole('button', { name: '下一页' }).click();
  await answerWords(page, Array.from({ length: 5 }, () => '完全无关'));

  await expect(page.getByRole('heading', { name: '本关完成' })).toBeVisible();
  await expect(page.getByTestId('result-core-hit')).toHaveText('0');
  await expect(page.getByTestId('result-correct-partial')).toHaveText('0');
  await expect(page.getByTestId('result-review')).toHaveText('10');
  await expect(page.getByTestId('feedback-new-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-new-forgotten')).toHaveText('5');
  await expect(page.getByTestId('feedback-new-forgotten-rate')).toHaveText('100%');
  await expect(page.getByTestId('feedback-review-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-review-forgotten')).toHaveText('5');
  await expect(page.getByTestId('feedback-review-forgotten-rate')).toHaveText('100%');
});

test('core demo controls expose observable local behavior', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-09');
  await page.getByRole('button', { name: '播放发音' }).click();
  await expect(page.getByRole('status')).toContainText('正在播放');
  await expect(page.getByRole('status')).toContainText('播放完成', { timeout: 1_000 });
  await page.getByRole('button', { name: '文字作答' }).click();
  await page.getByLabel('中文词义').fill('范围');
  await page.getByRole('button', { name: '确认答案' }).click();
  await page.getByRole('button', { name: '继续' }).click();
  await expect(page.locator('.word-row--active')).toContainText('range');
  await expect(page.getByRole('status')).toHaveText('发音待播放');
  const reviewState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v1') ?? '{}'));
  expect(Object.keys(reviewState.results ?? {})).toHaveLength(0);
  expect(reviewState.activeWordId).toBe('w0001');

  await openUi(page, 'UI-31');
  const feedbackToggle = page.getByRole('button', { name: '答案后立即反馈' });
  await expect(feedbackToggle).toHaveAttribute('aria-pressed', 'true');
  await feedbackToggle.click();
  await expect(feedbackToggle).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('已关闭')).toBeVisible();

  await openUi(page, 'UI-34');
  await page.getByRole('button', { name: '查看 JSON 预览' }).click();
  await expect(page.getByRole('dialog')).toContainText('"dailyGoal"');
  await page.getByRole('button', { name: '复制 JSON' }).click();
  await expect(page.getByRole('button', { name: '已复制' })).toBeVisible();
  await page.getByRole('button', { name: '关闭预览' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();

  await openUi(page, 'UI-37');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.getByRole('status')).toContainText('正在恢复');
  await expect(page.getByRole('status')).toContainText('恢复完成', { timeout: 1_000 });
  await page.getByRole('button', { name: '返回今日' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-07');
});

test('text answer keeps a visible way to dismiss the keyboard without losing the draft', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-09');
  await page.getByRole('button', { name: '文字作答' }).click();

  const answer = page.getByLabel('中文词义');
  await answer.fill('范围');
  await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'true');

  const dismiss = page.getByRole('button', { name: '收起键盘' });
  await expect(dismiss).toBeVisible();
  await dismiss.click();

  await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'false');
  await expect(answer).toHaveValue('范围');
  await expect(page.getByRole('button', { name: '确认答案' })).toBeVisible();
});

test('navigating to another screen resets the shared mobile scroll position', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-18');

  const mobileScroll = page.locator('.mobile-scroll');
  await mobileScroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => mobileScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  await openUi(page, 'UI-27');
  await expect.poll(() => mobileScroll.evaluate((element) => element.scrollTop)).toBe(0);
});

test('sign out persists across reload while retaining local learning state', async ({ page }) => {
  await page.goto('/');
  await completeOnboarding(page);
  await openUi(page, 'UI-33');
  await page.getByRole('button', { name: '退出演示账号' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-01');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02', { timeout: 1_000 });
});

test('sync queue stays idempotent, persists retry, and isolates review fixtures', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-30');
  await page.getByRole('button', { name: /离线与同步/ }).click();
  await expect(page.getByText('3 个待同步')).toBeVisible();
  await page.getByRole('button', { name: '重试全部同步' }).click();
  await expect(page.getByText('没有待处理事件')).toBeVisible();

  await page.getByRole('button', { name: '返回' }).click();
  await page.getByRole('button', { name: /离线与同步/ }).click();
  await expect(page.getByText('没有待处理事件')).toBeVisible();

  await page.getByRole('button', { name: '返回' }).click();
  await openUi(page, 'UI-35');
  await expect(page.getByText('评审样例 · 3 个待同步')).toBeVisible();
  await page.getByRole('button', { name: '返回' }).click();
  await page.getByRole('button', { name: /离线与同步/ }).click();
  await expect(page.getByText('没有待处理事件')).toBeVisible();
});

test('custom vocabulary fields enforce readable bounds and the 500-word ceiling', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-23');
  await page.getByLabel('词单名称').fill('A'.repeat(61));
  await expect(page.getByLabel('词单名称')).toHaveValue('A'.repeat(60));

  await openUi(page, 'UI-24');
  await page.getByLabel('英文单词').fill('o'.repeat(81));
  await page.getByLabel('中文标准义').fill('海'.repeat(161));
  await expect(page.getByLabel('英文单词')).toHaveValue('o'.repeat(80));
  await expect(page.getByLabel('中文标准义')).toHaveValue('海'.repeat(160));

  await page.evaluate(() => {
    localStorage.setItem('word-quest-demo-custom-v1', JSON.stringify({
      version: 1,
      customListName: '满额词单',
      customWords: Array.from({ length: 500 }, (_, index) => ({ id: `custom-${index}`, lemma: `word${index}`, definition: '释义' })),
      ruleApproved: false,
      answerFeedbackEnabled: true,
    }));
  });
  await page.reload();
  await openUi(page, 'UI-24');
  await expect(page.getByText('已达 500 词上限')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存单词' })).toBeDisabled();
});

test('completed level can run an isolated voice preview and return to device settings', async ({ page }) => {
  await page.goto('/');
  await enterChallenge(page);
  await answerWords(page, CORRECT_ANSWERS.slice(0, 5));
  await page.getByRole('button', { name: '下一页' }).click();
  await answerWords(page, CORRECT_ANSWERS.slice(5));
  await expect(page.getByRole('heading', { name: '本关完成' })).toBeVisible();
  await expect(page.getByTestId('feedback-new-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-new-forgotten')).toHaveText('0');
  await expect(page.getByTestId('feedback-new-forgotten-rate')).toHaveText('0%');
  await expect(page.getByTestId('feedback-review-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-review-forgotten')).toHaveText('0');
  await expect(page.getByTestId('feedback-review-forgotten-rate')).toHaveText('0%');

  await openUi(page, 'UI-32');
  await page.getByRole('button', { name: '体验语音 Mock' }).click();
  await page.getByRole('button', { name: '停止录音' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-12', { timeout: 1_500 });
  await page.getByRole('button', { name: '确认并评分' }).click();
  await expect(page.getByRole('button', { name: '取消并返回设备设置' })).toBeVisible();
  await expect(page.getByTestId('answer-feedback')).toBeVisible({ timeout: 1_500 });
  await page.getByRole('button', { name: '继续' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-32');
});

test('voice preview header back clears preview mode before normal challenge resumes', async ({ page }) => {
  await page.goto('/');
  await completeOnboarding(page);
  await openUi(page, 'UI-32');
  await page.getByRole('button', { name: '体验语音 Mock' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-10');
  await page.getByRole('button', { name: '返回' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-32');

  await openUi(page, 'UI-08');
  await page.getByRole('button', { name: '进入本关' }).click();
  await page.getByRole('button', { name: '文字作答' }).click();
  await page.getByLabel('中文词义').fill('范围');
  await page.getByRole('button', { name: '确认答案' }).click();
  await page.getByRole('button', { name: '继续' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  await expect(page.locator('.word-row--active')).toContainText('prejudice');
});

test('review feedback fixtures override business feedback without mutating results', async ({ page }) => {
  await page.goto('/');
  await enterChallenge(page);
  await page.getByRole('button', { name: '文字作答' }).click();
  await page.getByLabel('中文词义').fill('范围');
  await page.getByRole('button', { name: '确认答案' }).click();
  await expect(page.getByTestId('answer-feedback')).toContainText('Correct');
  await expect(page.getByTestId('answer-feedback')).toHaveAttribute('role', 'status');

  await openUi(page, 'UI-15');
  await expect(page.getByTestId('answer-feedback')).toContainText('Partial');
  await expect(page.getByTestId('answer-feedback')).not.toContainText('Correct');
  await expect(page.getByTestId('word-row')).toHaveCount(5);
  await expect(page.getByTestId('word-row').first()).toContainText('range');
  await expect(page.getByTestId('answer-feedback')).toContainText('范围；一系列');
  await expect(page.getByTestId('answer-feedback')).not.toContainText('偏见；成见');
  await openUi(page, 'UI-18');
  await expect(page.getByText(/评审样例/)).toBeVisible();
  await expect(page.getByText('10 / 10')).toBeVisible();
  await expect(page.getByTestId('result-core-hit')).toHaveText('10');
  await expect(page.getByTestId('result-correct-partial')).toHaveText('10');
  await expect(page.getByTestId('result-grade-breakdown')).toHaveText('0 / 0 / 0');
  await expect(page.getByTestId('result-review')).toHaveText('0');
  await expect(page.getByTestId('feedback-new-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-new-forgotten')).toHaveText('0');
  await expect(page.getByTestId('feedback-new-forgotten-rate')).toHaveText('0%');
  await expect(page.getByTestId('feedback-review-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-review-forgotten')).toHaveText('0');
  await expect(page.getByTestId('feedback-review-forgotten-rate')).toHaveText('0%');
  await expect(page.getByTestId('report-date')).toHaveText('2026-08-01');
  await expect(page.getByTestId('report-student-name')).toHaveText('学习者');
  await expect(page.getByTestId('report-grade-band')).toHaveText('初中');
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
  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v1') ?? '{}'));
  expect(Object.keys(persisted.results ?? {})).toHaveLength(1);
  expect(persisted.activeWordId).toBe('word-prejudice');
});

test('mixed real answers calculate new and review feedback from completed word ids', async ({ page }) => {
  await page.goto('/');
  await enterChallenge(page);
  await answerWords(page, ['范围', '先入为主的看法', '完全无关']);
  await page.getByRole('button', { name: '不会' }).click();
  await page.getByRole('button', { name: '继续' }).click();
  await answerWords(page, ['大蒜']);
  await page.getByRole('button', { name: '下一页' }).click();
  await answerWords(page, CORRECT_ANSWERS.slice(5));

  await expect(page.getByRole('heading', { name: '本关完成' })).toBeVisible();
  await expect(page.getByTestId('result-core-hit')).toHaveText('7');
  await expect(page.getByTestId('result-correct-partial')).toHaveText('8');
  await expect(page.getByTestId('result-grade-breakdown')).toHaveText('1 / 1 / 1');
  await expect(page.getByTestId('result-review')).toHaveText('2');
  await expect(page.getByTestId('feedback-new-learned-label')).toHaveText('新学已完成词数');
  await expect(page.getByTestId('feedback-new-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-new-forgotten')).toHaveText('2');
  await expect(page.getByTestId('feedback-new-forgotten-rate')).toHaveText('40%');
  await expect(page.getByTestId('feedback-review-learned-label')).toHaveText('复习已完成词数');
  await expect(page.getByTestId('feedback-review-learned')).toHaveText('5');
  await expect(page.getByTestId('feedback-review-forgotten')).toHaveText('0');
  await expect(page.getByTestId('feedback-review-forgotten-rate')).toHaveText('0%');
  await expect(page.getByTestId('report-today-recognized')).toHaveText('10');
  await expect(page.getByTestId('report-mastery-green')).toHaveText('7');
  await expect(page.getByTestId('report-mastery-yellow')).toHaveText('1');
  await expect(page.getByTestId('report-mastery-red')).toHaveText('2');
  await expect(page.getByTestId('report-round-progress')).toHaveText('100%');
  await expect(page.getByTestId('report-coach-comment')).toContainText('整体状态良好');
});

test('progress overview labels cumulative feedback as local mock data', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-27');

  await expect(page.getByTestId('cumulative-review-learned')).toHaveText('236');
  await expect(page.getByTestId('cumulative-review-forgotten')).toHaveText('10');
  await expect(page.getByTestId('cumulative-review-forgotten-rate')).toHaveText('4%');
  await expect(page.getByTestId('cumulative-new-learned')).toHaveText('40');
  await expect(page.getByTestId('cumulative-new-forgotten')).toHaveText('0');
  await expect(page.getByTestId('cumulative-new-forgotten-rate')).toHaveText('0%');
  await expect(page.getByTestId('cumulative-today-total')).toHaveText('50');
  await expect(page.getByTestId('cumulative-round-progress')).toHaveText('13%');
  await expect(page.getByTestId('cumulative-feedback-note')).toContainText('本地 Mock 累计示例');
  await expect(page.getByTestId('cumulative-review-learned-label')).toHaveText('复习词汇');
  await expect(page.getByTestId('cumulative-new-learned-label')).toHaveText('新学词汇');
});

test('learning feedback text meets the mobile readability gate', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-18');

  const textStyles = await page.locator(
    '.learning-feedback-panel .learning-feedback-heading p, .learning-feedback-panel .feedback-cohort-metrics small',
  ).evaluateAll((elements) => elements.map((element) => {
    const foreground = getComputedStyle(element);
    const backgroundElement = element.matches('small')
      ? element.parentElement
      : element.closest('.learning-feedback-panel');
    if (!backgroundElement) throw new Error('Missing feedback text background');
    return {
      text: element.textContent?.trim() ?? '',
      fontSize: Number.parseFloat(foreground.fontSize),
      color: foreground.color,
      backgroundColor: getComputedStyle(backgroundElement).backgroundColor,
    };
  }));

  expect(textStyles).toHaveLength(7);
  for (const style of textStyles) {
    expect(style.fontSize, `${style.text} font size`).toBeGreaterThanOrEqual(11);
    expect(
      contrastRatio(style.color, style.backgroundColor),
      `${style.text} contrast`,
    ).toBeGreaterThanOrEqual(4.5);
  }

  const readFeedbackLayout = () => page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="mobile-scroll"]');
    const grid = document.querySelector<HTMLElement>('.learning-feedback-panel .feedback-cohort-grid');
    if (!scroll || !grid) throw new Error('Missing feedback layout');
    return {
      clientWidth: scroll.clientWidth,
      scrollWidth: scroll.scrollWidth,
      columnCount: getComputedStyle(grid).gridTemplateColumns.split(' ').filter(Boolean).length,
    };
  });

  expect(await readFeedbackLayout()).toEqual({ clientWidth: 393, scrollWidth: 393, columnCount: 2 });
  await page.getByTestId('device-picker').click();
  await page.getByTestId('device-option-pixel-10').click();
  await expect(page.getByTestId('device-screen')).toHaveAttribute('data-device', 'pixel-10');
  expect(await readFeedbackLayout()).toEqual({ clientWidth: 427, scrollWidth: 427, columnCount: 2 });
});

test('learning feedback cohorts expose programmatic names', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-18');

  await expect(page.getByRole('article', { name: '新学词汇反馈' })).toBeVisible();
  await expect(page.getByRole('article', { name: '复习词汇反馈' })).toBeVisible();
});

test('completed business state still renders a read-only page-zero review challenge', async ({ page }) => {
  await page.goto('/');
  await enterChallenge(page);
  await answerWords(page, CORRECT_ANSWERS.slice(0, 5));
  await page.getByRole('button', { name: '下一页' }).click();
  await answerWords(page, CORRECT_ANSWERS.slice(5));
  await expect(page.getByRole('heading', { name: '本关完成' })).toBeVisible();

  await openUi(page, 'UI-09');
  await expect(page.getByTestId('word-row')).toHaveCount(5);
  await expect(page.getByTestId('word-row').first()).toContainText('range');
  await expect(page.locator('.word-row--active')).toContainText('range');
  await expect(page.getByRole('button', { name: '文字作答' })).toBeVisible();
  await page.getByRole('button', { name: '文字作答' }).click();
  await page.getByLabel('中文词义').fill('范围');
  await page.getByRole('button', { name: '确认答案' }).click();

  const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v1') ?? '{}'));
  expect(Object.keys(persisted.results ?? {})).toHaveLength(10);
  expect(persisted.activeWordId).toBeNull();
  expect(persisted.levelComplete).toBe(true);
});

test('selection controls expose radio semantics, navigation focus, and page help', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-04');
  await expect(page.getByRole('radiogroup', { name: '选择学段' })).toBeVisible();
  await page.getByRole('radio', { name: /初中/ }).click();
  await expect(page.getByRole('radio', { name: /初中/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', { name: /小学/ })).toHaveAttribute('tabindex', '-1');
  await expect(page.getByRole('radio', { name: /初中/ })).toHaveAttribute('tabindex', '0');
  await expect(page.getByRole('radio', { name: /高中/ })).toHaveAttribute('tabindex', '-1');
  await page.getByRole('radio', { name: /初中/ }).press('ArrowRight');
  await expect(page.getByRole('radio', { name: /高中/ })).toBeFocused();
  await expect(page.getByRole('radio', { name: /高中/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: /高中/ }).press('Home');
  await expect(page.getByRole('radio', { name: /小学/ })).toBeFocused();
  await expect(page.getByRole('radio', { name: /小学/ })).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('radio', { name: /小学/ }).press('End');
  await expect(page.getByRole('radio', { name: /高中/ })).toBeFocused();

  await openUi(page, 'UI-05');
  await expect(page.getByRole('radiogroup', { name: '选择每日词量' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: '选择每日词量' }).locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
  await openUi(page, 'UI-06');
  await expect(page.getByRole('radiogroup', { name: '选择语音模式' })).toBeVisible();
  await expect(page.getByRole('radiogroup', { name: '选择语音模式' }).locator('[role="radio"][tabindex="0"]')).toHaveCount(1);

  await openUi(page, 'UI-07');
  await expect(page.getByTestId('screen-focus')).toBeFocused();
  await page.getByRole('button', { name: '学习说明' }).click();
  await expect(page.getByRole('dialog')).toContainText('每页固定 5 词');
  await expect(page.getByRole('dialog')).toContainText('不连接真实短信、语音、AI 或云同步');
  await page.getByRole('button', { name: '关闭学习说明' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
});

test('UI-06 and UI-32 consistently model offline device speech capability', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-06');

  const deviceOffline = page.getByRole('radio', {
    name: /设备侧离线语音.*本机中文 ASR 可用，离线时也可语音作答/,
  });
  const cloudOnline = page.getByRole('radio', {
    name: /在线云端语音.*需联网；离线时自动降级为中文文字作答/,
  });
  const textOffline = page.getByRole('radio', {
    name: /离线文字模式.*设备 ASR 不可用，仅使用中文文字作答/,
  });

  await expect(deviceOffline).toHaveAttribute('aria-checked', 'true');
  await expect(cloudOnline).toBeVisible();
  await expect(textOffline).toBeVisible();
  await expect(page.getByText('能力检测为确定性 Mock，不代表真实设备结果')).toBeVisible();

  await cloudOnline.click();
  await expect(cloudOnline).toHaveAttribute('aria-checked', 'true');

  await openUi(page, 'UI-32');
  await expect(page.getByRole('radio', {
    name: /设备侧离线语音.*本机中文 ASR 可用，离线时也可语音作答/,
  })).toBeVisible();
  await expect(page.getByRole('radio', {
    name: /在线云端语音.*需联网；离线时自动降级为中文文字作答/,
  })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('radio', {
    name: /离线文字模式.*设备 ASR 不可用，仅使用中文文字作答/,
  })).toBeVisible();
  await expect(page.getByText('以下结果为本地 Mock，不访问硬件权限。')).toBeVisible();

  await page.reload();
  await openUi(page, 'UI-32');
  await expect(page.getByRole('radio', {
    name: /在线云端语音.*需联网；离线时自动降级为中文文字作答/,
  })).toHaveAttribute('aria-checked', 'true');
});
