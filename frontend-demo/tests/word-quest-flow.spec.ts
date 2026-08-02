import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.clear());
});

test('student01 logs in, selects the grade 8 library, previews 30 words, and starts group 1', async ({ page }) => {
  await page.goto('/');

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await expect(page.getByRole('heading', { name: '欢迎来到联赢智学' })).toBeVisible();
  await expect(page.getByText('把每个词，学得更扎实')).toBeVisible();
  expect.soft(await page.evaluate(() => {
    const layout = document.querySelector('.tablet-login-layout');
    return layout ? getComputedStyle(layout).display : null;
  })).toBe('flex');

  const account = page.getByLabel('账号');
  const password = page.getByLabel('密码');
  await expect(account).toHaveAttribute('type', 'text');
  await expect(password).toHaveAttribute('type', 'password');
  await account.fill('student01');
  await password.fill('123456');
  const login = page.getByRole('button', { name: '登录', exact: true });
  await expect.poll(async () => (await login.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await login.click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-04');
  await expect(page.getByRole('heading', { name: '你需要学习哪一个词库？' })).toBeVisible();
  await expect(page.getByRole('button', { name: /八年级上册英语单词/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /中小学核心种子词汇/ })).toContainText('本地 Mock');
  expect.soft(await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll('.tablet-library-card'));
    return { count: cards.length, display: cards[0] ? getComputedStyle(cards[0]).display : null };
  })).toEqual({ count: 3, display: 'grid' });
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-08');
  await expect.soft(page.getByText('30词学习组预览', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '八年级上册 · 第1单元' })).toBeVisible();
  await expect(page.getByText('第1组', { exact: true })).toBeVisible();
  await expect(page.getByText('30 个待学词')).toBeVisible();
  await expect(page.getByText('第1单元中的第1个学习组')).toBeVisible();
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

  await page.getByRole('button', { name: '开始第1组' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
});

test('invalid password is rejected on the review route and Enter submits the login form', async ({ page }) => {
  await page.goto('/?review=1');

  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('wrong-password');
  await page.getByLabel('密码').press('Enter');

  await expect(page.getByRole('alert')).toHaveText('账号或密码错误。');
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-02');
});
