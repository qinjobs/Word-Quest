import { expect, test, type Page } from '@playwright/test';
import { SCREEN_CATALOG } from '../src/demo/mockData';

test.use({ viewport: { width: 1366, height: 900 } });

const DEVICES = [
  { id: 'ipad-landscape', label: 'iPad Landscape', platform: 'ios', width: 1180, height: 820 },
  { id: 'android-tablet', label: 'Android Tablet', platform: 'android', width: 1280, height: 800 },
] as const;

async function selectDevice(page: Page, device: (typeof DEVICES)[number]) {
  const option = page.getByRole('group', { name: '评审设备' })
    .getByRole('button', { name: device.label, exact: true });
  await option.click();
  await expect(option).toHaveAttribute('aria-pressed', 'true');

  const screen = page.getByTestId('tablet-screen');
  await expect(screen).toHaveAttribute('data-device', device.id);
  await expect(screen).toHaveAttribute('data-platform', device.platform);
  expect(await screen.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
  }))).toEqual({ width: device.width, height: device.height });
}

for (const device of DEVICES) {
  test(`${device.label} review navigator renders all 37 tablet screens without overflow or runtime errors`, async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.goto('/?review=1');
    await selectDevice(page, device);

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

      const overflow = await page.getByTestId('tablet-screen').evaluate((tabletScreen) => {
        const scroll = tabletScreen.querySelector<HTMLElement>('[data-testid="mobile-scroll"]');
        const content = tabletScreen.querySelector<HTMLElement>('[data-testid="mobile-scroll-content"]');
        if (!scroll || !content) throw new Error('Missing tablet scroll viewport.');
        return {
          screen: tabletScreen.scrollWidth - tabletScreen.clientWidth,
          scroll: scroll.scrollWidth - scroll.clientWidth,
          content: content.scrollWidth - content.clientWidth,
        };
      });
      expect(overflow.screen, `${screen.uiId} tablet-screen overflow`).toBeLessThanOrEqual(1);
      expect(overflow.scroll, `${screen.uiId} mobile-scroll overflow`).toBeLessThanOrEqual(1);
      expect(overflow.content, `${screen.uiId} content overflow`).toBeLessThanOrEqual(1);

      const visibleButtons = await page.getByTestId('tablet-screen').locator('button:visible').evaluateAll((buttons) =>
        buttons.map((button) => {
          return {
            label: button.getAttribute('aria-label') ?? button.textContent?.replace(/\s+/g, ' ').trim() ?? 'unnamed button',
            width: button.offsetWidth,
            height: button.offsetHeight,
          };
        }),
      );
      expect(visibleButtons.length, `${screen.uiId} has an in-screen action`).toBeGreaterThan(0);
      for (const button of visibleButtons) {
        expect(button.width, `${screen.uiId} ${button.label} touch width`).toBeGreaterThanOrEqual(44);
        expect(button.height, `${screen.uiId} ${button.label} touch height`).toBeGreaterThanOrEqual(44);
      }
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
}
