import { expect, test, type Page } from '@playwright/test';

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
  await page.getByRole('button', { name: '初中' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('button', { name: '每天 10 词' }).click();
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByRole('button', { name: '在线语音 + 文字降级' }).click();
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
  await expect(page.locator('.word-row--active')).toContainText('prejudice');
  await expect(page.getByRole('status')).toHaveText('发音待播放');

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
