import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 1366, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.clear();
    const instrumentedWindow = window as typeof window & { demoLearningStorageWrites: number };
    instrumentedWindow.demoLearningStorageWrites = 0;
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(key, value) {
      if (key === 'word-quest-demo-state-v2') instrumentedWindow.demoLearningStorageWrites += 1;
      originalSetItem.call(this, key, value);
    };
  });
});

test('student01 logs in, selects the grade 8 library, previews 30 words, and starts group 1', async ({ page }) => {
  await page.goto('/');

  await page.evaluate(() => {
    const instrumentedWindow = window as typeof window & { demoUiHistory: string[] };
    instrumentedWindow.demoUiHistory = [];
    const record = () => {
      const uiId = document.querySelector('[data-testid="current-ui-id"]')?.textContent?.trim();
      if (uiId && instrumentedWindow.demoUiHistory.at(-1) !== uiId) instrumentedWindow.demoUiHistory.push(uiId);
    };
    record();
    new MutationObserver(record).observe(document.body, { childList: true, subtree: true, characterData: true });
  });

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await expect(page.getByRole('heading', { name: '欢迎来到联赢智学' })).toBeVisible();
  await expect(page.getByText('把每个词，学得更扎实')).toBeVisible();
  expect.soft(await page.evaluate(() => {
    const layout = document.querySelector('.tablet-login-layout');
    return layout ? getComputedStyle(layout).display : null;
  })).toBe('flex');

  const account = page.getByLabel('账号');
  const password = page.getByLabel('密码');
  const loginForm = page.locator('form.tablet-login-layout');
  await expect(loginForm).toHaveCount(1);
  await expect(account).toHaveAttribute('type', 'text');
  await expect(account).toHaveAttribute('autocomplete', 'username');
  await expect(password).toHaveAttribute('type', 'password');
  await expect(password).toHaveAttribute('autocomplete', 'current-password');
  await account.fill('student01');
  await password.fill('123456');
  const login = page.getByRole('button', { name: '登录', exact: true });
  await expect(login).toHaveAttribute('type', 'submit');
  await expect.poll(async () => (await login.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await password.press('Enter');

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-04');
  await expect(page.getByRole('heading', { name: '你需要学习哪一个词库？' })).toBeVisible();
  await expect(page.getByRole('button', { name: /八年级上册英语单词/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /中小学核心种子词汇/ })).toContainText('本地 Mock');
  expect.soft(await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.tablet-library-card'));
    return { count: cards.length, display: cards[0] ? getComputedStyle(cards[0]).display : null };
  })).toEqual({ count: 8, display: 'grid' });
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect.soft(page.getByText('30词学习组预览', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '八年级上册 · 第1单元' })).toBeVisible();
  await expect(page.getByText('第 1 / 1 组', { exact: true })).toBeVisible();
  await expect(page.getByText('30 个待学词')).toBeVisible();
  await expect(page.getByText('保留原词表分类，每组最多 30 词')).toBeVisible();
  const previewWords = page.getByTestId('preview-word');
  await expect(previewWords).toHaveCount(30);
  await expect(previewWords.first()).toContainText('dinosaur');
  await expect(previewWords.last()).toContainText('schedule');
  await page.setViewportSize({ width: 1024, height: 600 });
  await expect(previewWords).toHaveCount(30);
  expect.soft(await page.evaluate(() => {
    const grid = document.querySelector('.tablet-preview-grid');
    if (!grid) return null;
    const style = getComputedStyle(grid);
    return { display: style.display, columns: style.gridTemplateColumns.trim().split(/\s+/u).length };
  })).toEqual({ display: 'grid', columns: 6 });

  await page.getByRole('button', { name: '开始本组' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  await expect.poll(() => page.evaluate(() => (
    window as typeof window & { demoUiHistory: string[] }
  ).demoUiHistory)).toEqual(['UI-02', 'UI-04', 'UI-08', 'UI-09']);
  expect(await page.evaluate(() => (
    window as typeof window & { demoUiHistory: string[] }
  ).demoUiHistory.filter((uiId) => ['UI-03', 'UI-05', 'UI-06', 'UI-10', 'UI-11', 'UI-12', 'UI-13', 'UI-14', 'UI-15', 'UI-16'].includes(uiId)))).toEqual([]);
});

test('student01 loads an imported high-school library and answers from its isolated first group', async ({ page }) => {
  await page.goto('/?asr=mock');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByLabel('密码').press('Enter');

  await page.getByRole('button', { name: /高考英语核心高频 688 词/ }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect(page.getByRole('heading', { name: '核心高频 688 词' })).toBeVisible();
  await expect(page.getByText('第 1 / 23 组', { exact: true })).toBeVisible();
  const previewWords = page.getByTestId('preview-word');
  await expect(previewWords).toHaveCount(30);
  await expect(previewWords.first()).toContainText('personal');

  await page.getByRole('button', { name: '开始本组' }).click();
  await expect(page.locator('.tablet-word-card--current')).toContainText('personal');
  await page.getByRole('button', { name: '作答', exact: true }).click();
  await expect(page.getByTestId('instant-feedback')).toContainText('回答正确');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-17');
  await expect(page.getByTestId('standard-definition')).toHaveText('私人的');
});

test('topic-classified middle-school library shows its source topic and never reuses high-school words', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByLabel('密码').press('Enter');

  await page.getByRole('button', { name: /中考英语基础词汇（话题分类）/ }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect(page.getByRole('heading', { name: '①家庭人员' })).toBeVisible();
  await expect(page.getByTestId('preview-word').first()).toContainText('aunt');
  await expect(page.getByTestId('preview-word').filter({ hasText: 'personal' })).toHaveCount(0);
});

test('invalid password is rejected on the review route and Enter submits the login form', async ({ page }) => {
  await page.goto('/?review=1');

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('wrong-password');
  await page.getByLabel('密码').press('Enter');

  await expect(page.getByRole('alert')).toHaveText('账号或密码错误。');
  await page.getByLabel('密码').fill('still-wrong');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByLabel('密码').press('Enter');
  await expect(page.getByRole('alert')).toHaveText('账号或密码错误。');
  await page.getByLabel('账号').fill('student02');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
});

test('review UI-08 starts the isolated grade 8 fixture without writing business learning state', async ({ page }) => {
  await page.goto('/?review=1');
  await page.getByRole('button', { name: /^UI-08/ }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect(page.getByTestId('review-fixture-notice')).toContainText('评审隔离 Fixture');
  await expect(page.getByText('八年级上册英语单词', { exact: true })).toBeVisible();
  const before = await page.evaluate(() => ({
    snapshot: localStorage.getItem('word-quest-demo-state-v2'),
    writes: (window as typeof window & { demoLearningStorageWrites: number }).demoLearningStorageWrites,
  }));

  await page.getByRole('button', { name: '开始本组' }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
  await expect(page.getByTestId('review-fixture-notice')).toContainText('评审隔离 Fixture');
  await expect(page.locator('.tablet-word-card--current')).toContainText('dinosaur');
  const after = await page.evaluate(() => ({
    snapshot: localStorage.getItem('word-quest-demo-state-v2'),
    writes: (window as typeof window & { demoLearningStorageWrites: number }).demoLearningStorageWrites,
  }));
  expect(after).toEqual(before);
});

test('review bottom navigation and UI-08 actions stay on the isolated review route', async ({ page }) => {
  await page.goto('/?review=1');
  await page.getByRole('button', { name: /^UI-07/ }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-07');

  await page.getByRole('button', { name: '今日', exact: true }).click();
  await page.getByRole('button', { name: /开始闯关/ }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect(page.getByTestId('review-fixture-notice')).toBeVisible();
  await expect(page.getByText('隔离词库 Fixture')).toBeVisible();
});
