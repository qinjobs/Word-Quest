import { expect, test, type Page } from '@playwright/test';

const FIRST_PAGE_ANSWERS = ['范围', '偏见', '预测', '福利', '大蒜'];
const SECOND_PAGE_ANSWERS = ['好奇的', '旅程', '保护', '古代的', '改善'];

async function answerCurrentPage(page: Page, answers: string[]) {
  for (const answer of answers) {
    await page.getByRole('button', { name: '文字作答' }).click();
    const field = page.getByLabel('中文词义');
    await field.fill(answer);
    await page.getByRole('button', { name: '确认答案' }).click();
    await expect(page.getByTestId('answer-feedback')).toBeVisible();
    await page.getByRole('button', { name: '继续' }).click();
  }
}

test('student completes login, onboarding, and a ten-word challenge', async ({ page }) => {
  await page.goto('/');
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

  await expect(page.getByText('10 个待学')).toBeVisible();
  await page.getByRole('button', { name: '开始闯关' }).click();
  await expect(page.getByText('10 词 · 2 页')).toBeVisible();
  await page.getByRole('button', { name: '进入本关' }).click();

  await expect(page.getByTestId('word-row')).toHaveCount(5);
  await answerCurrentPage(page, FIRST_PAGE_ANSWERS);
  await page.getByRole('button', { name: '下一页' }).click();

  await expect(page.getByTestId('word-row')).toHaveCount(5);
  await answerCurrentPage(page, SECOND_PAGE_ANSWERS);
  await expect(page.getByRole('heading', { name: '本关完成' })).toBeVisible();
  await expect(page.getByText('10 / 10')).toBeVisible();
});
