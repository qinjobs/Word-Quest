import { expect, test, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const instrumentedWindow = window as typeof window & {
      microphoneRequests: number;
      webSpeechRequests: number;
    };
    instrumentedWindow.microphoneRequests = 0;
    instrumentedWindow.webSpeechRequests = 0;

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: () => {
          instrumentedWindow.microphoneRequests += 1;
          throw new Error('The tablet demo must not request microphone access.');
        },
      },
    });
    Object.defineProperty(window, 'SpeechRecognition', {
      configurable: true,
      get: () => {
        instrumentedWindow.webSpeechRequests += 1;
        throw new Error('The tablet demo must not access Web Speech.');
      },
    });
    Object.defineProperty(window, 'webkitSpeechRecognition', {
      configurable: true,
      get: () => {
        instrumentedWindow.webSpeechRequests += 1;
        throw new Error('The tablet demo must not access Web Speech.');
      },
    });
  });
});

async function enterTabletChallenge(page: Page, query = '') {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/${query}`);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();
  await page.getByRole('button', { name: '开始第1组' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
}

async function expectNoBrowserSpeechAccess(page: Page) {
  expect(await page.evaluate(() => {
    const instrumentedWindow = window as typeof window & {
      microphoneRequests: number;
      webSpeechRequests: number;
    };
    return {
      microphoneRequests: instrumentedWindow.microphoneRequests,
      webSpeechRequests: instrumentedWindow.webSpeechRequests,
    };
  })).toEqual({ microphoneRequests: 0, webSpeechRequests: 0 });
}

test('correct speech shows icon feedback then the standard answer', async ({ page }) => {
  await enterTabletChallenge(page);

  await expect(page.locator('.tablet-word-carousel')).toBeVisible();
  await expect(page.locator('.tablet-word-card--current')).toContainText('dinosaur');
  await expect(page.getByText('1 / 30', { exact: true })).toBeVisible();
  await expect(page.getByText('离线语音模拟', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByText('正在聆听', { exact: true })).toBeVisible();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答正确');
  await expect(page.getByTestId('instant-feedback').locator('svg')).toHaveCount(1);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('standard-definition')).toHaveText('恐龙');
  await expect(page.getByTestId('answer-result-label')).toHaveText('回答正确');
  await expectNoBrowserSpeechAccess(page);
});

test('the deterministic second word produces wrong feedback', async ({ page }) => {
  await enterTabletChallenge(page);
  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await page.getByRole('button', { name: '下一个单词' }).click();
  await expect(page.locator('.tablet-word-card--current')).toContainText('intelligent');

  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答错误');
  await expect(page.getByTestId('instant-feedback').locator('svg')).toHaveCount(1);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('standard-definition')).toContainText('有才智的');
  await expect(page.getByTestId('answer-result-label')).toHaveText('回答错误');
});

test('不会 skips recognition and opens UI-17 without instant error feedback', async ({ page }) => {
  await enterTabletChallenge(page);

  await page.getByRole('button', { name: '不会', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('answer-result-label')).toHaveText('不会');
  await expect(page.getByTestId('instant-feedback')).toHaveCount(0);
  await expectNoBrowserSpeechAccess(page);
});

test('no speech remains retryable and does not advance progress', async ({ page }) => {
  await enterTabletChallenge(page, '?mockSpeech=no-speech');
  await expect(page.getByText(/QA Mock.*no-speech/)).toBeVisible();

  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('未听到有效作答，请重试。');
  await expect(page.getByText('1 / 30', { exact: true })).toBeVisible();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  await expect(page.getByRole('button', { name: '作答', exact: true })).toBeEnabled();
  const learningState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v2') ?? '{}'));
  expect(Object.keys(learningState.results ?? {})).toHaveLength(0);
  expect(learningState.activeWordId).toBe('g8s1-0001');
});

test('unavailable speech presents student-safe fixture copy without dispatch', async ({ page }) => {
  await enterTabletChallenge(page, '?mockSpeech=unavailable');
  await expect(page.getByText(/QA Mock.*unavailable/)).toBeVisible();

  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('评审数据不可用，请联系老师。');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  const learningState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v2') ?? '{}'));
  expect(Object.keys(learningState.results ?? {})).toHaveLength(0);
  expect(learningState.activeWordId).toBe('g8s1-0001');
});

test('blocked feedback audio keeps visual feedback and navigation', async ({ page }) => {
  await enterTabletChallenge(page, '?mockAudio=blocked');
  await expect(page.getByText(/QA Mock.*blocked/)).toBeVisible();

  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答正确');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('standard-definition')).toHaveText('恐龙');
});

test('first result reload resumes UI-09 with one result and word two active', async ({ page }) => {
  await enterTabletChallenge(page);
  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');

  await page.reload();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  await expect(page.locator('.tablet-word-card--current')).toContainText('intelligent');
  await expect(page.getByText('2 / 30', { exact: true })).toBeVisible();
  const learningState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v2') ?? '{}'));
  expect(Object.keys(learningState.results ?? {})).toHaveLength(1);
  expect(learningState.activeWordId).toBe('g8s1-0002');
});

test('answer button ignores rapid duplicate activation and navigation aborts pending recognition', async ({ page }) => {
  await enterTabletChallenge(page);
  const answerButton = page.getByRole('button', { name: '作答', exact: true });
  await answerButton.dblclick({ delay: 10 });
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  let learningState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v2') ?? '{}'));
  expect(Object.keys(learningState.results ?? {})).toHaveLength(1);

  await page.getByRole('button', { name: '下一个单词' }).click();
  await answerButton.click();
  await expect(page.getByText('正在聆听', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await page.waitForTimeout(900);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  learningState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v2') ?? '{}'));
  expect(Object.keys(learningState.results ?? {})).toHaveLength(1);
});

test('review UI-09 and UI-17 use immutable read-only fixtures', async ({ page }) => {
  await page.goto('/?review=1');
  const before = await page.evaluate(() => localStorage.getItem('word-quest-demo-state-v2'));

  await openUi(page, 'UI-09');
  await expect(page.getByTestId('review-fixture-notice')).toContainText('评审只读 Fixture');
  await expect(page.locator('.tablet-word-card--current')).toContainText('dinosaur');
  await expect(page.getByText('1 / 30', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '作答', exact: true })).toBeDisabled();

  await openUi(page, 'UI-17');
  await expect(page.getByTestId('standard-definition')).toHaveText('恐龙');
  await expect(page.getByTestId('answer-result-label')).toHaveText('回答正确');
  await page.getByRole('button', { name: '播放发音' }).click();
  await expect(page.getByRole('status')).toContainText('发音 Mock');
  await expect(page.getByText(/transcript|example/i)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('word-quest-demo-state-v2'))).toBe(before);
});

test('UI-31 presents answer feedback as a fixed capability instead of an ineffective toggle', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-31');

  await expect(page.getByText('作答后图标与提示音', { exact: true })).toBeVisible();
  await expect(page.getByText('固定开启', { exact: true })).toBeVisible();
  await expect(page.locator('.locked-setting').filter({ hasText: '固定开启' }).locator('svg')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '答案后立即反馈' })).toHaveCount(0);
  await expect(page.getByText('已关闭', { exact: true })).toHaveCount(0);
});

test('UI-32 voice preview page action returns cleanly and can start a fresh preview', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-32');
  const before = await page.evaluate(() => localStorage.getItem('word-quest-demo-state-v2'));

  await page.getByRole('button', { name: '体验离线语音 Mock' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-10');
  await expect(page.getByTestId('voice-preview-catalog')).toContainText('只读状态预览');
  await page.getByRole('button', { name: '返回设备设置' }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-32');
  await expect(page.getByRole('button', { name: '体验离线语音 Mock' })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('word-quest-demo-state-v2'))).toBe(before);

  await page.getByRole('button', { name: '体验离线语音 Mock' }).click();
  await expect(page.getByTestId('voice-preview-catalog')).toBeVisible();
  await page.getByRole('button', { name: '返回设备设置' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-32');
});

test('UI-32 voice preview AppHeader back clears preview mode', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-32');

  await page.getByRole('button', { name: '体验离线语音 Mock' }).click();
  await expect(page.getByTestId('voice-preview-catalog')).toBeVisible();
  await page.getByRole('button', { name: '返回', exact: true }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-32');
  await page.getByRole('button', { name: '体验离线语音 Mock' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-10');
  await expect(page.getByTestId('voice-preview-catalog')).toBeVisible();
});

test('aborted non-DOM recognition errors are ignored after leaving UI-09', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'DOMException', {
      configurable: true,
      value: function MockDOMException(message = '', name = 'Error') {
        const error = new Error(message);
        error.name = name;
        return error;
      },
    });
  });
  const consoleErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  await enterTabletChallenge(page);

  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByText('正在聆听', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await page.waitForTimeout(700);

  expect(consoleErrors.filter((message) => message.includes('Offline speech Mock failed.'))).toEqual([]);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
});

test.describe('Task7 reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('removes motion while retaining muted adjacent cards and visible feedback', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterTabletChallenge(page);

    const cardStyles = await page.locator('.tablet-word-card').evaluateAll((cards) => cards.map((card) => {
      const style = getComputedStyle(card);
      return { opacity: style.opacity, transitionProperty: style.transitionProperty };
    }));
    expect(cardStyles).toEqual([
      { opacity: '0.58', transitionProperty: 'none' },
      { opacity: '1', transitionProperty: 'none' },
      { opacity: '0.58', transitionProperty: 'none' },
    ]);

    await page.getByRole('button', { name: '作答', exact: true }).click();
    await expect(page.getByTestId('instant-feedback')).toBeVisible();
    await expect(page.getByTestId('instant-feedback')).toHaveCSS('opacity', '1');
  });
});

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

test('core demo controls expose observable local behavior', async ({ page }) => {
  await page.goto('/?review=1');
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
