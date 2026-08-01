import { expect, test, type Locator, type Page } from '@playwright/test';

type DeviceCase = {
  id: 'iphone' | 'pixel-10';
  label: 'iPhone' | 'Pixel 10';
  width: number;
  height: number;
};

const DEVICES: DeviceCase[] = [
  { id: 'iphone', label: 'iPhone', width: 393, height: 852 },
  { id: 'pixel-10', label: 'Pixel 10', width: 427, height: 952 },
];

const RGB = {
  green950: 'rgb(5, 46, 38)',
  green500: 'rgb(54, 212, 122)',
  amber400: 'rgb(247, 190, 74)',
  orange500: 'rgb(244, 119, 69)',
  paper: 'rgb(248, 251, 248)',
};

async function openUi(page: Page, uiId: string) {
  const choice = page.getByRole('button', { name: new RegExp(`^${uiId}`) });
  if (!(await choice.isVisible())) {
    await page.getByRole('button', { name: '页面目录' }).click();
  }
  await choice.click();
  await expect(page.getByTestId('current-ui-id')).toHaveText(uiId);
  await page.getByTestId('mobile-scroll').evaluate((element) => {
    element.scrollTop = 0;
  });
}

async function selectDevice(page: Page, device: DeviceCase) {
  const screen = page.getByTestId('device-screen');
  if ((await screen.getAttribute('data-device')) !== device.id) {
    await page.getByTestId('device-picker').click();
    await page.getByTestId(`device-option-${device.id}`).click();
  }
  await expect(screen).toHaveAttribute('data-device', device.id);
  const dimensions = await screen.evaluate((element) => ({
    width: element.clientWidth,
    height: element.clientHeight,
  }));
  expect(dimensions).toEqual({ width: device.width, height: device.height });
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.evaluate(() => {
    const screen = document.querySelector<HTMLElement>('[data-testid="device-screen"]');
    const scroll = document.querySelector<HTMLElement>('[data-testid="mobile-scroll"]');
    const content = document.querySelector<HTMLElement>('[data-testid="mobile-scroll-content"]');
    if (!screen || !scroll || !content) throw new Error('Missing mobile viewport');
    return {
      screenOverflow: screen.scrollWidth - screen.clientWidth,
      scrollOverflow: scroll.scrollWidth - scroll.clientWidth,
      contentOverflow: content.scrollWidth - content.clientWidth,
    };
  });
  expect(metrics.screenOverflow).toBeLessThanOrEqual(1);
  expect(metrics.scrollOverflow).toBeLessThanOrEqual(1);
  expect(metrics.contentOverflow).toBeLessThanOrEqual(1);
}

async function scrollToEnd(page: Page) {
  const remaining = await page.getByTestId('mobile-scroll').evaluate(async (element) => {
    element.scrollTop = element.scrollHeight;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    return element.scrollHeight - element.clientHeight - element.scrollTop;
  });
  expect(remaining).toBeLessThanOrEqual(1);
}

async function expectTouchTarget(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box, 'touch target must be rendered').not.toBeNull();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
}

async function expectUnobstructed(locator: Locator) {
  await expect(locator).toBeInViewport();
  const isTopmost = await locator.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const hit = document.elementFromPoint(
      bounds.left + bounds.width / 2,
      bounds.top + bounds.height / 2,
    );
    return hit === element || (hit !== null && element.contains(hit));
  });
  expect(isTopmost, 'control center must be reachable by pointer').toBe(true);
}

async function tabTo(page: Page, locator: Locator) {
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error('Control was not reachable through dialog keyboard focus order');
}

async function expectHighContrastFocus(locator: Locator) {
  const focus = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineWidth: parseFloat(style.outlineWidth),
      outlineStyle: style.outlineStyle,
      boxShadow: style.boxShadow,
    };
  });
  const hasOutline = focus.outlineWidth >= 2 && focus.outlineStyle !== 'none';
  const hasShadow = focus.boxShadow !== 'none';
  expect(hasOutline || hasShadow, 'focused control needs a visible high-contrast indicator').toBe(true);
}

async function focusWithKeyboard(page: Page, locator: Locator) {
  await page.getByTestId('screen-focus').focus();
  for (let index = 0; index < 12; index += 1) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error('Control was not reachable through keyboard focus order');
}

async function expectVisibleButtonsMeetTouchTarget(page: Page, minimumCount: number) {
  const metrics = await page.getByTestId('device-screen').locator('button:visible').evaluateAll((buttons) =>
    buttons.map((button) => {
      const box = button.getBoundingClientRect();
      return {
        label: button.getAttribute('aria-label') ?? button.textContent?.replace(/\s+/g, ' ').trim() ?? 'unnamed button',
        width: box.width,
        height: box.height,
      };
    }),
  );
  expect(metrics.length).toBeGreaterThanOrEqual(minimumCount);
  for (const metric of metrics) {
    expect(metric.width, `${metric.label} touch width`).toBeGreaterThanOrEqual(44);
    expect(metric.height, `${metric.label} touch height`).toBeGreaterThanOrEqual(44);
  }
}

for (const device of DEVICES) {
  test(`${device.label} keeps challenge and feedback screens reachable without overflow`, async ({ page }) => {
    await page.goto('/?review=1');
    await selectDevice(page, device);

    await openUi(page, 'UI-09');
    await expect(page.getByTestId('word-row')).toHaveCount(5);
    await expect(page.locator('.word-row--active')).toContainText('range');
    await expect(page.getByRole('button', { name: '文字作答' })).toBeInViewport();
    await expectTouchTarget(page.getByRole('button', { name: '文字作答' }));
    await expectNoHorizontalOverflow(page);
    await scrollToEnd(page);

    await openUi(page, 'UI-18');
    await expectNoHorizontalOverflow(page);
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
    const feedbackColumns = await page.locator('.learning-feedback-panel .feedback-cohort-card').evaluateAll((cards) =>
      cards.map((card) => Math.round(card.getBoundingClientRect().top)),
    );
    expect(feedbackColumns).toHaveLength(2);
    expect(feedbackColumns[0]).toBe(feedbackColumns[1]);
    await scrollToEnd(page);
    const completionButton = page.getByRole('button', { name: '完成并返回今日' });
    await expectUnobstructed(completionButton);
    await expectTouchTarget(completionButton);

    await openUi(page, 'UI-27');
    await expectNoHorizontalOverflow(page);
    await scrollToEnd(page);
    const nav = page.getByRole('navigation', { name: '主导航' });
    await expect(nav).toBeInViewport();
    for (const name of ['今日', '词库', '进度', '我的']) {
      await expectTouchTarget(nav.getByRole('button', { name }));
      await expectUnobstructed(nav.getByRole('button', { name }));
    }
  });

  test(`${device.label} removes root navigation while the form keyboard is open and closes it before routing`, async ({ page }) => {
    await page.goto('/?review=1');
    await selectDevice(page, device);

    await openUi(page, 'UI-23');
    const listName = page.getByLabel('词单名称');
    await listName.focus();
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'true');
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
    await expectUnobstructed(listName);

    await page.getByRole('button', { name: '返回' }).click();
    await expect(page.getByTestId('current-ui-id')).toHaveText('UI-20');
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'false');

    await openUi(page, 'UI-24');
    const lemma = page.getByLabel('英文单词');
    await lemma.focus();
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'true');
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
    await expectUnobstructed(lemma);

    await page.getByRole('button', { name: '页面目录' }).click();
    await page.getByRole('button', { name: /^UI-37/ }).click();
    await expect(page.getByTestId('current-ui-id')).toHaveText('UI-37');
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'false');

    await openUi(page, 'UI-23');
    await scrollToEnd(page);
    await expectUnobstructed(page.getByRole('button', { name: '保存词单' }));
    await openUi(page, 'UI-24');
    await scrollToEnd(page);
    await expectUnobstructed(page.getByRole('button', { name: '保存单词' }));
  });

  test(`${device.label} keeps primary navigation fixed above safe areas on all root screens`, async ({ page }) => {
    await page.goto('/?review=1');
    await selectDevice(page, device);

    for (const uiId of ['UI-07', 'UI-20', 'UI-27', 'UI-30']) {
      await openUi(page, uiId);
      const nav = page.getByRole('navigation', { name: '主导航' });
      await expect(nav).toBeInViewport();
      await expect(nav).toHaveCSS('position', 'absolute');
      const before = await nav.boundingBox();
      expect(before).not.toBeNull();
      const safeClearance = await page.evaluate(() => {
        const screen = document.querySelector<HTMLElement>('[data-testid="device-screen"]');
        const navElement = document.querySelector<HTMLElement>('.bottom-nav');
        if (!screen || !navElement) throw new Error('Missing root navigation bounds');
        return screen.getBoundingClientRect().bottom - navElement.getBoundingClientRect().bottom;
      });
      expect(safeClearance).toBeGreaterThanOrEqual(device.id === 'iphone' ? 43 : 57);

      await page.getByTestId('mobile-scroll').evaluate(async (element) => {
        element.scrollTop = Math.min(160, element.scrollHeight - element.clientHeight);
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      });
      const after = await nav.boundingBox();
      expect(after).not.toBeNull();
      expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);

      await scrollToEnd(page);
      const clearance = await page.evaluate(() => {
        const navElement = document.querySelector<HTMLElement>('.bottom-nav');
        const screen = document.querySelector<HTMLElement>('.screen-content > section');
        const finalContent = screen?.lastElementChild as HTMLElement | null;
        if (!navElement || !finalContent) throw new Error('Missing root navigation content');
        return navElement.getBoundingClientRect().top - finalContent.getBoundingClientRect().bottom;
      });
      expect(clearance).toBeGreaterThanOrEqual(0);
    }
  });

  test(`${device.label} gives every UI-31 and UI-37 button a real 44px touch target`, async ({ page }) => {
    await page.goto('/?review=1');
    await selectDevice(page, device);

    await openUi(page, 'UI-31');
    await expectVisibleButtonsMeetTouchTarget(page, 10);
    await expectNoHorizontalOverflow(page);

    await openUi(page, 'UI-37');
    await expectVisibleButtonsMeetTouchTarget(page, 7);
    await expectNoHorizontalOverflow(page);
  });
}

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

test('reference tokens are inherited and visibly drive challenge result states', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-09');

  const tokens = await page.locator('.word-quest-app').evaluate((element) => {
    const style = getComputedStyle(element);
    return Object.fromEntries([
      '--green-950', '--green-900', '--green-800', '--green-500',
      '--amber-400', '--orange-500', '--paper', '--ink', '--muted',
    ].map((name) => [name, style.getPropertyValue(name).trim().toLowerCase()]));
  });
  expect(tokens).toEqual({
    '--green-950': '#052e26',
    '--green-900': '#073f34',
    '--green-800': '#0a5b49',
    '--green-500': '#36d47a',
    '--amber-400': '#f7be4a',
    '--orange-500': '#f47745',
    '--paper': '#f8fbf8',
    '--ink': '#14382f',
    '--muted': '#87a89f',
  });
  await expect(page.locator('.challenge-screen')).toHaveCSS('background-color', RGB.green950);
  await expect(page.getByTestId('word-row').first()).toHaveCSS('background-color', RGB.paper);

  const resultStates = [
    { uiId: 'UI-14', label: 'Correct', color: RGB.green500 },
    { uiId: 'UI-15', label: 'Partial', color: RGB.amber400 },
    { uiId: 'UI-16', label: 'Wrong', color: RGB.orange500 },
    { uiId: 'UI-17', label: 'Revealed', color: RGB.orange500 },
  ];
  for (const state of resultStates) {
    await openUi(page, state.uiId);
    const feedback = page.getByTestId('answer-feedback');
    await expect(feedback).toContainText(state.label);
    await expect(feedback).toHaveClass(new RegExp(`feedback-card--${state.label.toLowerCase()}`));
    await expect(feedback.locator('.feedback-heading > span')).toHaveCSS('color', state.color);
  }
});

test('core controls meet touch, focus, and disabled-state gates', async ({ page }) => {
  await page.goto('/?review=1');
  const reviewTrigger = page.locator('.review-trigger');
  await expectTouchTarget(reviewTrigger);
  await reviewTrigger.focus();
  const reviewFocus = await reviewTrigger.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(reviewFocus.width).toBeGreaterThanOrEqual(2);
  expect(reviewFocus.style).not.toBe('none');

  await openUi(page, 'UI-02');
  await expectTouchTarget(page.getByRole('button', { name: '获取验证码' }));

  await openUi(page, 'UI-09');
  const answerButton = page.getByRole('button', { name: '文字作答' });
  await focusWithKeyboard(page, answerButton);
  const answerFocus = await answerButton.evaluate((element) => {
    const style = getComputedStyle(element);
    return { width: parseFloat(style.outlineWidth), style: style.outlineStyle };
  });
  expect(answerFocus.width).toBeGreaterThanOrEqual(2);
  expect(answerFocus.style).not.toBe('none');

  await openUi(page, 'UI-14');
  await expectTouchTarget(page.getByRole('button', { name: '继续' }));

  await openUi(page, 'UI-35');
  const disabled = page.getByRole('button', { name: '评审样例只读' });
  await expect(disabled).toBeDisabled();
  const opacity = Number(await disabled.evaluate((element) => getComputedStyle(element).opacity));
  expect(opacity).toBeLessThanOrEqual(0.55);
});

test('rule, help, and reset sheets expose visible keyboard focus on actionable buttons', async ({ page }) => {
  await page.goto('/?review=1');
  const sheets = [
    {
      uiId: 'UI-25',
      open: '打开规则审核面板',
      action: '批准规则',
    },
    {
      uiId: 'UI-07',
      open: '学习说明',
      action: '关闭学习说明',
    },
    {
      uiId: 'UI-34',
      open: '重置 DEMO',
      action: '取消',
    },
  ];

  for (const sheet of sheets) {
    await openUi(page, sheet.uiId);
    await page.getByRole('button', { name: sheet.open, exact: true }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    const action = dialog.getByRole('button', { name: sheet.action, exact: true });
    await tabTo(page, action);
    await expect(action).toBeFocused();
    await expectUnobstructed(action);
    await expectHighContrastFocus(action);
    await action.click();
    await expect(dialog).not.toBeVisible();
  }
});

test('settlement hero and device status remain legible across light and dark surfaces', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-18');
  await expect(page.getByRole('heading', { name: '本关完成' })).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(page.locator('.status-bar')).toHaveCSS('color', 'rgb(20, 56, 47)');
  await expect(page.locator('.status-indicator-svg').first()).toHaveCSS('filter', 'none');
});

test('word and feedback motion stays inside the restrained timing gate', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-09');
  const motion = await page.getByTestId('word-row').evaluateAll((rows) => rows.map((row) => {
    const style = getComputedStyle(row);
    return {
      animationName: style.animationName,
      delayMs: parseFloat(style.animationDelay) * 1_000,
      transitionMs: parseFloat(style.transitionDuration) * 1_000,
    };
  }));
  expect(motion).toHaveLength(5);
  expect(motion.map((entry) => entry.delayMs)).toEqual([0, 40, 80, 120, 160]);
  expect(motion.every((entry) => entry.animationName === 'word-row-enter')).toBe(true);
  expect(motion[0].transitionMs).toBeGreaterThanOrEqual(180);
  expect(motion[0].transitionMs).toBeLessThanOrEqual(240);

  await openUi(page, 'UI-14');
  const feedbackMotion = await page.getByTestId('answer-feedback').evaluate((element) => {
    const style = getComputedStyle(element);
    return { name: style.animationName, durationMs: parseFloat(style.animationDuration) * 1_000 };
  });
  expect(feedbackMotion.name).toBe('feedback-reveal');
  expect(feedbackMotion.durationMs).toBeGreaterThan(0);
  expect(feedbackMotion.durationMs).toBeLessThanOrEqual(260);
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('disables app-owned challenge and feedback motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/?review=1');
    expect(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
    await openUi(page, 'UI-09');
    const rowMotion = await page.getByTestId('word-row').evaluateAll((rows) => rows.map((element) => {
      const style = getComputedStyle(element);
      return {
        animationName: style.animationName,
        animationDelay: style.animationDelay,
        transitionProperty: style.transitionProperty,
        opacity: style.opacity,
        transform: style.transform,
      };
    }));
    expect(rowMotion).toHaveLength(5);
    for (const row of rowMotion) {
      expect(row.animationName).toBe('none');
      expect(row.animationDelay).toBe('0s');
      expect(row.transitionProperty).toBe('none');
      expect(row.opacity).toBe('1');
      expect(row.transform).toBe('none');
    }

    await openUi(page, 'UI-14');
    const feedbackMotion = await page.getByTestId('answer-feedback').evaluate((element) => {
      const style = getComputedStyle(element);
      return {
        animationName: style.animationName,
        animationDelay: style.animationDelay,
        transitionProperty: style.transitionProperty,
        opacity: style.opacity,
        transform: style.transform,
      };
    });
    expect(feedbackMotion).toEqual({
      animationName: 'none',
      animationDelay: '0s',
      transitionProperty: 'none',
      opacity: '1',
      transform: 'none',
    });
  });
});
