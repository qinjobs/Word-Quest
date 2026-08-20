import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1366, height: 900 } });

const LEARNING_STORAGE_KEY = 'word-quest-demo-state-v2';
const CUSTOM_STORAGE_KEY = 'word-quest-demo-custom-v1';
const GROUP_WORD_IDS = Array.from({ length: 30 }, (_, index) => `g8s1-${String(index + 1).padStart(4, '0')}`);

function completedLearningSnapshot(reportAcknowledged = true) {
  const results = Object.fromEntries(GROUP_WORD_IDS.map((wordId, index) => [wordId, {
    wordId,
    grade: 'revealed',
    answeredAt: new Date(Date.UTC(2026, 7, 2, 8, 0, index + 1)).toISOString(),
    confidence: 1,
    matched: [],
    missing: ['本地测试释义'],
    feedback: '已查看答案，下一次请独立作答。',
  }]));
  return {
    schemaVersion: 2,
    authenticated: true,
    onboardingComplete: true,
    selectedLibraryId: 'grade8-s1',
    selectedUnitId: 'grade8-s1-unit1',
    selectedGroupId: 'grade8-s1-unit1-group1',
    sessionStartedAt: '2026-08-02T08:00:00.000Z',
    gradeBand: '初中',
    dailyGoal: 30,
    speechMode: 'offline',
    activeWordId: null,
    lastCompletedWordId: GROUP_WORD_IDS.at(-1),
    wordStates: Object.fromEntries(GROUP_WORD_IDS.map((wordId) => [wordId, 'revealed'])),
    results,
    levelComplete: true,
    reportAcknowledged,
    pendingSync: 3,
    sessionWordIds: GROUP_WORD_IDS,
  };
}

async function enterCompletedBusinessState(page: Page, reportAcknowledged = true) {
  await page.goto('/');
  await page.evaluate(({ key, snapshot }) => {
    localStorage.setItem(key, JSON.stringify(snapshot));
  }, { key: LEARNING_STORAGE_KEY, snapshot: completedLearningSnapshot(reportAcknowledged) });
  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText(reportAcknowledged ? 'UI-19' : 'UI-18');
}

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
  const params = new URLSearchParams(query);
  params.set('asr', 'mock');
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto(`/?${params.toString()}`);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();
  await page.getByRole('button', { name: '开始本组' }).click();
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

function watchExternalRequests(page: Page) {
  const externalRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (!['http:', 'https:'].includes(url.protocol)) return;
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return;
    externalRequests.push(request.url());
  });
  return externalRequests;
}

test('normal UI prepares the device-side offline speech runtime and exposes accessible progress', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();
  await page.getByRole('button', { name: '开始第1组' }).click();

  await expect(page.getByText('设备侧离线语音', { exact: true })).toBeVisible();
  await expect(page.getByTestId('speech-prepare-progress')).toHaveAttribute('aria-live', 'polite');
  await expect(page.getByText('离线语音已就绪', { exact: true })).toBeVisible({ timeout: 20_000 });
});

test('review UI-09 keeps the local Mock label and never touches microphone or network', async ({ page }) => {
  const externalRequests = watchExternalRequests(page);
  await page.goto('/?review=1');
  await openUi(page, 'UI-09');

  await expect(page.getByTestId('speech-runtime-label')).toHaveText('LOCAL MOCK · 不访问麦克风或网络');
  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expectNoBrowserSpeechAccess(page);
  expect(externalRequests).toEqual([]);
});

test('correct speech shows icon feedback then the standard answer', async ({ page }) => {
  const externalRequests = watchExternalRequests(page);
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
  expect(externalRequests).toEqual([]);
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
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await enterTabletChallenge(page, '?mockSpeech=unavailable');
  await expect(page.getByText(/QA Mock.*unavailable/)).toBeVisible();

  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('评审数据不可用，请联系老师。');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  const learningState = await page.evaluate(() => JSON.parse(localStorage.getItem('word-quest-demo-state-v2') ?? '{}'));
  expect(Object.keys(learningState.results ?? {})).toHaveLength(0);
  expect(learningState.activeWordId).toBe('g8s1-0001');
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('microphone permission denial stays on UI-09 without recording an answer', async ({ page }) => {
  await enterTabletChallenge(page, '?mockSpeech=permission-denied');

  await page.getByRole('button', { name: '作答', exact: true }).click();

  await expect(page.getByRole('alert')).toHaveText('麦克风权限被拒绝，请允许后重试。');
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

test('review UI-09 and UI-17 use isolated interactive fixtures', async ({ page }) => {
  await page.goto('/?review=1');
  const before = await page.evaluate(() => localStorage.getItem('word-quest-demo-state-v2'));

  await openUi(page, 'UI-09');
  await expect(page.getByTestId('review-fixture-notice')).toContainText('评审隔离 Fixture');
  await expect(page.locator('.tablet-word-card--current')).toContainText('dinosaur');
  await expect(page.getByText('1 / 30', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '作答', exact: true })).toBeEnabled();

  await openUi(page, 'UI-17');
  await expect(page.getByTestId('standard-definition')).toHaveText('恐龙');
  await expect(page.getByTestId('answer-result-label')).toHaveText('回答正确');
  await page.getByRole('button', { name: '播放发音' }).click();
  await expect(page.getByRole('status')).toContainText('发音 Mock');
  await expect(page.getByText(/transcript|example/i)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('word-quest-demo-state-v2'))).toBe(before);
});

test('all review mutations stay inside independent learning and custom fixtures', async ({ page }) => {
  test.setTimeout(45_000);
  const learningSnapshot = completedLearningSnapshot(true);
  const customSnapshot = {
    version: 1,
    customListName: '真实业务词单',
    customWords: [{ id: 'business-1', lemma: 'business', definition: '业务快照' }],
    ruleApproved: false,
    answerFeedbackEnabled: true,
  };
  await page.addInitScript(({ learningKey, customKey, learning, custom }) => {
    localStorage.setItem(learningKey, JSON.stringify(learning));
    localStorage.setItem(customKey, JSON.stringify(custom));
    const instrumentedWindow = window as typeof window & {
      reviewStorageMutations: { setItem: number; removeItem: number };
    };
    instrumentedWindow.reviewStorageMutations = { setItem: 0, removeItem: 0 };
    const originalSetItem = Storage.prototype.setItem;
    const originalRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function setItem(key, value) {
      if (key === learningKey || key === customKey) instrumentedWindow.reviewStorageMutations.setItem += 1;
      originalSetItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function removeItem(key) {
      if (key === learningKey || key === customKey) instrumentedWindow.reviewStorageMutations.removeItem += 1;
      originalRemoveItem.call(this, key);
    };
  }, {
    learningKey: LEARNING_STORAGE_KEY,
    customKey: CUSTOM_STORAGE_KEY,
    learning: learningSnapshot,
    custom: customSnapshot,
  });
  await page.goto('/?review=1');
  const before = await page.evaluate(({ learningKey, customKey }) => ({
    learning: localStorage.getItem(learningKey),
    custom: localStorage.getItem(customKey),
    mutations: (window as typeof window & {
      reviewStorageMutations: { setItem: number; removeItem: number };
    }).reviewStorageMutations,
  }), { learningKey: LEARNING_STORAGE_KEY, customKey: CUSTOM_STORAGE_KEY });

  await openUi(page, 'UI-02');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-04');
  await page.getByRole('button', { name: /中小学核心种子词汇/ }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect(page.getByTestId('review-fixture-notice')).toBeVisible();

  await openUi(page, 'UI-23');
  await page.getByLabel('词单名称').fill('评审隔离词单');
  await page.getByRole('button', { name: '保存词单' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-22');
  await expect(page.getByRole('heading', { name: '评审隔离词单' })).toBeVisible();

  await openUi(page, 'UI-24');
  await page.getByLabel('英文单词').fill('reviewonly');
  await page.getByLabel('中文标准义').fill('仅评审可见');
  await page.getByRole('button', { name: '保存单词' }).click();
  await expect(page.getByText('reviewonly', { exact: true })).toBeVisible();

  await openUi(page, 'UI-25');
  await page.getByRole('button', { name: '批准规则', exact: true }).click();
  await page.getByRole('button', { name: '撤回批准', exact: true }).click();
  await page.getByRole('button', { name: '打开规则审核面板', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '批准规则', exact: true }).click();
  await expect(page.getByText('规则已批准', { exact: true })).toBeVisible();

  await openUi(page, 'UI-31');
  await page.getByRole('radio', { name: '20', exact: true }).click();
  await expect(page.getByRole('radio', { name: '20', exact: true })).toHaveAttribute('aria-checked', 'true');

  await openUi(page, 'UI-32');
  await page.getByRole('button', { name: '体验离线语音 Mock' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-10');
  await page.getByRole('button', { name: '返回设备设置' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-32');

  await openUi(page, 'UI-33');
  await page.getByRole('button', { name: '退出演示账号' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');

  await openUi(page, 'UI-34');
  await page.getByRole('button', { name: '重置 DEMO' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认重置' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');

  await openUi(page, 'UI-35');
  await page.getByRole('button', { name: '重试全部同步' }).click();
  await expect(page.getByText('没有待处理事件')).toBeVisible();

  await openUi(page, 'UI-18');
  await page.getByRole('button', { name: '完成并返回今日' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
  await page.getByRole('button', { name: '词库', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-20');

  const after = await page.evaluate(({ learningKey, customKey }) => ({
    learning: localStorage.getItem(learningKey),
    custom: localStorage.getItem(customKey),
    mutations: (window as typeof window & {
      reviewStorageMutations: { setItem: number; removeItem: number };
    }).reviewStorageMutations,
  }), { learningKey: LEARNING_STORAGE_KEY, customKey: CUSTOM_STORAGE_KEY });
  expect(after).toEqual(before);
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

test('legacy false answer feedback is normalized to true in storage and export', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.clear();
    localStorage.setItem('word-quest-demo-custom-v1', JSON.stringify({
      version: 1,
      customListName: '旅行必备词',
      customWords: [],
      ruleApproved: false,
      answerFeedbackEnabled: false,
    }));
  });
  await page.goto('/?review=1');

  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem('word-quest-demo-custom-v1');
    return raw ? JSON.parse(raw).answerFeedbackEnabled : null;
  })).toBe(true);

  await openUi(page, 'UI-34');
  await page.getByRole('button', { name: '查看 JSON 预览' }).click();
  await expect(page.getByRole('dialog')).toContainText('"answerFeedbackEnabled": true');
  await expect(page.getByRole('dialog')).not.toContainText('"answerFeedbackEnabled": false');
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

async function openUi(page: Page, uiId: string) {
  const choice = page.getByRole('button', { name: new RegExp(`^${uiId}`) });
  if (!(await choice.isVisible())) {
    await page.getByRole('button', { name: '页面目录' }).click();
  }
  await choice.click();
  await expect(page.getByTestId('current-ui-id')).toHaveText(uiId);
}

async function logInToLibrarySelection(page: Page) {
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-04');
}

test('refresh restores the authenticated library selection within one second', async ({ page }) => {
  await page.goto('/');
  await logInToLibrarySelection(page);
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08', { timeout: 1_000 });
  await expect(page.getByText('八年级上册英语单词', { exact: true })).toBeVisible();
});

test('review navigator can hold UI-01 for inspection', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-01');
  await page.waitForTimeout(900);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-01');
});

test('custom word survives reload and damaged custom storage falls back safely', async ({ page }) => {
  await enterCompletedBusinessState(page);
  await page.getByRole('button', { name: '词库', exact: true }).click();
  await page.getByRole('button', { name: /^自定义词单 / }).click();
  await page.getByRole('button', { name: '新增单词' }).click();
  await page.getByLabel('英文单词').fill('ocean');
  await page.getByLabel('中文标准义').fill('海洋');
  await page.getByRole('button', { name: '保存单词' }).click();
  await expect(page.getByText('ocean')).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: '词库', exact: true }).click();
  await page.getByRole('button', { name: /^自定义词单 / }).click();
  await expect(page.getByText('ocean')).toBeVisible();
  await expect(page.getByText('海洋')).toBeVisible();

  await page.evaluate(() => localStorage.setItem('word-quest-demo-custom-v1', '{broken'));
  await page.reload();
  await expect(page.getByTestId('storage-warning')).toBeVisible();
  await expect(page.getByTestId('tablet-screen')).toBeVisible();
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
  await openUi(page, 'UI-21');

  const mobileScroll = page.locator('.mobile-scroll');
  await mobileScroll.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect.poll(() => mobileScroll.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);

  await openUi(page, 'UI-27');
  await expect.poll(() => mobileScroll.evaluate((element) => element.scrollTop)).toBe(0);
});

test('sign out persists across reload while retaining local learning state', async ({ page }) => {
  await enterCompletedBusinessState(page);
  await page.getByRole('button', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: /账号与安全/ }).click();
  await page.getByRole('button', { name: '退出演示账号' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02', { timeout: 1_000 });
});

test('sync queue stays idempotent, persists retry, and isolates review fixtures', async ({ page }) => {
  await enterCompletedBusinessState(page);
  await page.getByRole('button', { name: '我的', exact: true }).click();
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
  await page.getByRole('button', { name: '重试全部同步' }).click();
  await expect(page.getByText('没有待处理事件')).toBeVisible();
  await page.getByRole('button', { name: '返回' }).click();
  await page.getByRole('button', { name: /离线与同步/ }).click();
  await expect(page.getByText('没有待处理事件')).toBeVisible();

  const business = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), LEARNING_STORAGE_KEY);
  expect(business.pendingSync).toBe(0);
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
  await page.evaluate(({ key, snapshot }) => {
    localStorage.setItem(key, JSON.stringify(snapshot));
  }, { key: LEARNING_STORAGE_KEY, snapshot: completedLearningSnapshot(true) });
  await page.reload();
  await page.getByRole('button', { name: '词库', exact: true }).click();
  await page.getByRole('button', { name: /^自定义词单 / }).click();
  await page.getByRole('button', { name: '新增单词' }).click();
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

test('an unacknowledged completed report resumes UI-18 then acknowledgement persists UI-19', async ({ page }) => {
  await enterCompletedBusinessState(page, false);
  await expect(page.getByTestId('report-completed')).toHaveText('30 / 30');

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-18');
  await page.getByRole('button', { name: '完成并返回今日' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
  await expect(page.getByRole('heading', { name: '今天的 30 个词已完成' })).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
});

test('acknowledged completion stays complete from Today and returns to UI-19', async ({ page }) => {
  await enterCompletedBusinessState(page, false);
  await page.getByRole('button', { name: '完成并返回今日' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
  await page.getByRole('button', { name: '今日', exact: true }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-07');
  await expect(page.getByRole('heading', { name: '今日任务已完成' })).toBeVisible();
  await expect(page.getByRole('button', { name: '开始闯关' })).toHaveCount(0);
  await expect(page.getByTestId('current-ui-id')).not.toHaveText(/UI-0[89]/);

  await page.getByRole('button', { name: '返回学习报告' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
  await expect(page.getByRole('heading', { name: '今天的 30 个词已完成' })).toBeVisible();
});

test('thirty-word report opens after completing the group with 不会', async ({ page }) => {
  test.setTimeout(60_000);
  await enterTabletChallenge(page);

  for (let index = 0; index < 30; index += 1) {
    await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
    await page.getByRole('button', { name: '不会', exact: true }).click();
    await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
    await page.getByRole('button', { name: '下一个单词' }).click();
  }

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-18');
  await expect(page.getByTestId('report-total')).toHaveText('30');
  await expect(page.getByTestId('report-completed')).toHaveText('30 / 30');
  await expect(page.getByTestId('report-correct')).toHaveText('0');
  await expect(page.getByTestId('report-wrong')).toHaveText('0');
  await expect(page.getByTestId('report-revealed')).toHaveText('30');
  await expect(page.getByTestId('report-accuracy')).toHaveText('0%');
  await expect(page.getByTestId('report-duration')).toHaveText(/^\d+分\d+秒$/);
  await expect(page.getByTestId('report-coach-comment')).toHaveText('已经开始积累，优先复习错误和不会的单词。');

  const counts = await Promise.all([
    page.getByTestId('report-correct').textContent(),
    page.getByTestId('report-wrong').textContent(),
    page.getByTestId('report-revealed').textContent(),
  ]);
  expect(counts.reduce((sum, value) => sum + Number(value), 0)).toBe(30);
  await expect(page.getByText(/partial/i)).toHaveCount(0);
  await expect(page.getByText('黄色词汇', { exact: true })).toHaveCount(0);
  await expect(page.getByText(/两页共 10 词|本轮总数.*10/)).toHaveCount(0);

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-18');
  await page.getByRole('button', { name: '完成并返回今日' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
  await expect(page.getByRole('heading', { name: '今天的 30 个词已完成' })).toBeVisible();
  await expect(page.getByText('比昨天多完成 30 词')).toBeVisible();

  await page.reload();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-19');
  await expect(page.getByRole('heading', { name: '今天的 30 个词已完成' })).toBeVisible();
});

test('direct report fixture is isolated and contains thirty correct results', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/?review=1');
  const before = await page.evaluate(() => JSON.stringify(Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, index) => {
      const key = localStorage.key(index) ?? '';
      return [key, localStorage.getItem(key)];
    }),
  )));
  await openUi(page, 'UI-18');

  await expect(page.getByTestId('review-fixture-notice')).toContainText('评审隔离 Fixture');
  await expect(page.getByTestId('report-total')).toHaveText('30');
  await expect(page.getByTestId('report-completed')).toHaveText('30 / 30');
  await expect(page.getByTestId('report-correct')).toHaveText('30');
  await expect(page.getByTestId('report-wrong')).toHaveText('0');
  await expect(page.getByTestId('report-revealed')).toHaveText('0');
  await expect(page.getByTestId('report-accuracy')).toHaveText('100%');
  await expect(page.getByTestId('report-coach-comment')).toHaveText('掌握扎实，可以继续下一组。');
  await expect(page.getByText('本地 Mock 账号', { exact: false })).toBeVisible();
  await expect(page.getByText('词库', { exact: true })).toBeVisible();
  await expect(page.getByText('课程', { exact: true })).toBeVisible();
  await expect(page.getByText(/partial/i)).toHaveCount(0);
  await expect(page.getByText('黄色词汇', { exact: true })).toHaveCount(0);

  const geometry = await page.evaluate(() => {
    const scroll = document.querySelector<HTMLElement>('[data-testid="mobile-scroll"]');
    const screen = document.querySelector<HTMLElement>('.tablet-report-screen');
    const button = screen?.querySelector<HTMLElement>('.primary-button');
    if (!scroll || !screen || !button) throw new Error('Missing tablet report layout.');
    return {
      scrollClientWidth: scroll.clientWidth,
      scrollWidth: scroll.scrollWidth,
      scrollClientHeight: scroll.clientHeight,
      scrollHeight: scroll.scrollHeight,
      buttonMinHeight: Number.parseFloat(getComputedStyle(button).minHeight),
      documentWidth: document.documentElement.scrollWidth,
      viewportWidth: window.innerWidth,
      documentHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
    };
  });
  expect(geometry.scrollWidth).toBe(geometry.scrollClientWidth);
  expect(geometry.scrollHeight).toBeLessThanOrEqual(geometry.scrollClientHeight);
  expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
  expect(geometry.documentHeight).toBeLessThanOrEqual(geometry.viewportHeight);
  expect(geometry.buttonMinHeight).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => JSON.stringify(Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, index) => {
      const key = localStorage.key(index) ?? '';
      return [key, localStorage.getItem(key)];
    }),
  )))).toBe(before);
});

test('tablet library and learning-setting controls expose selection semantics, focus, and page help', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-04');
  const library = page.getByRole('button', { name: /八年级上册英语单词/ });
  await expect(library).toHaveAttribute('aria-pressed', 'false');
  await library.focus();
  await expect(library).toBeFocused();
  await expect.poll(async () => (await library.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

  await openUi(page, 'UI-31');
  const dailyGoal = page.getByRole('radiogroup', { name: '学习设置每日词量' });
  await expect(dailyGoal).toBeVisible();
  await expect(dailyGoal.locator('[role="radio"][tabindex="0"]')).toHaveCount(1);
  const selectedGoal = dailyGoal.locator('[role="radio"][tabindex="0"]');
  await selectedGoal.press('ArrowRight');
  await expect(dailyGoal.locator('[role="radio"][tabindex="0"]')).toBeFocused();

  for (const uiId of ['UI-03', 'UI-05', 'UI-06', 'UI-10', 'UI-11', 'UI-12', 'UI-13', 'UI-14', 'UI-15', 'UI-16']) {
    await openUi(page, uiId);
    await expect(page.getByTestId('screen-focus')).toContainText(/历史页面|CATALOG ONLY/);
  }

  await openUi(page, 'UI-07');
  await expect(page.getByRole('heading', { name: '30 个待学' })).toBeVisible();
  await expect(page.getByText('本学习组共 30 词')).toBeVisible();
  await expect(page.getByTestId('screen-focus')).toBeFocused();
  await page.getByRole('button', { name: '学习说明' }).click();
  await expect(page.getByRole('dialog')).toContainText('每个学习组最多 30 词');
  await expect(page.getByRole('dialog')).toContainText('不连接真实账号、语音、AI 或云同步');
  await page.getByRole('button', { name: '关闭学习说明' }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
});

test('UI-06 and UI-32 consistently disclose the local-only speech Mock', async ({ page }) => {
  await page.goto('/?review=1');
  const capabilityCopy = '正式版由 sherpa-onnx 设备侧离线识别；浏览器评审版为确定性 Mock，不请求麦克风或网络。';
  await openUi(page, 'UI-06');
  await expect(page.getByText('当前版本只保留设备侧离线语音，不访问真实麦克风或网络。')).toBeVisible();
  await expect(page.getByText(capabilityCopy)).toBeVisible();
  await expect(page.getByText('本页仅供评审目录查看，不在主路径中跳转')).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(0);

  await openUi(page, 'UI-32');
  await expect(page.getByText('以下结果为本地 Mock，不访问硬件权限。')).toBeVisible();
  await expect(page.getByText('麦克风：未调用 · 网络：不需要')).toBeVisible();
  await expect(page.getByText(capabilityCopy)).toBeVisible();
  await expect(page.getByRole('button', { name: '体验离线语音 Mock' })).toBeVisible();
  await expectNoBrowserSpeechAccess(page);
});
