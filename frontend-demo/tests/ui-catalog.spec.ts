import { expect, test } from '@playwright/test';
import { SCREEN_CATALOG } from '../src/demo/mockData';

test('review navigator renders all 37 concrete screens without console errors', async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/?review=1');

  for (const screen of SCREEN_CATALOG) {
    const choice = page.getByRole('button', { name: new RegExp(`^${screen.uiId}`) });
    if (!(await choice.isVisible())) await page.getByRole('button', { name: '页面目录' }).click();
    await choice.click();
    await expect(page.getByTestId('current-ui-id')).toHaveText(screen.uiId);
    await expect(page.getByText(screen.title, { exact: true }).first()).toBeVisible();
    const currentScreen = page.getByTestId('screen-focus');
    await expect(currentScreen).toHaveAttribute('aria-label', `当前屏幕 ${screen.uiId}`);
    await expect(currentScreen).toContainText(screen.title);
    await expect(currentScreen).not.toContainText(/undefined|null|\[object Object\]/);
    const visibleButtons = await page.getByTestId('device-screen').locator('button:visible').evaluateAll((buttons) =>
      buttons.map((button) => {
        const box = button.getBoundingClientRect();
        return {
          label: button.getAttribute('aria-label') ?? button.textContent?.replace(/\s+/g, ' ').trim() ?? 'unnamed button',
          width: box.width,
          height: box.height,
        };
      }),
    );
    for (const button of visibleButtons) {
      expect(button.width, `${screen.uiId} ${button.label} touch width`).toBeGreaterThanOrEqual(44);
      expect(button.height, `${screen.uiId} ${button.label} touch height`).toBeGreaterThanOrEqual(44);
    }
  }

  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
