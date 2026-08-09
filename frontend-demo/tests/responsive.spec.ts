import { expect, test, type Locator, type Page } from '@playwright/test';

test.use({ viewport: { width: 1366, height: 900 } });

type DeviceCase = {
  id: 'ipad-landscape' | 'android-tablet';
  label: 'iPad Landscape' | 'Android Tablet';
  platform: 'ios' | 'android';
  width: number;
  height: number;
};

const DEVICES: DeviceCase[] = [
  { id: 'ipad-landscape', label: 'iPad Landscape', platform: 'ios', width: 1180, height: 820 },
  { id: 'android-tablet', label: 'Android Tablet', platform: 'android', width: 1280, height: 800 },
];

const CORE_UI_IDS = ['UI-02', 'UI-04', 'UI-08', 'UI-09', 'UI-17', 'UI-18'] as const;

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
  const picker = page.getByRole('group', { name: '评审设备' });
  const option = picker.getByRole('button', { name: device.label, exact: true });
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

async function expectTouchTarget(locator: Locator) {
  const size = await locator.evaluate((element) => ({
    width: (element as HTMLElement).offsetWidth,
    height: (element as HTMLElement).offsetHeight,
  }));
  expect(size.width).toBeGreaterThanOrEqual(44);
  expect(size.height).toBeGreaterThanOrEqual(44);
}

async function expectVisibleButtonsMeetTouchTarget(page: Page, minimumCount = 1) {
  const metrics = await page.getByTestId('tablet-screen').locator('button:visible').evaluateAll((buttons) =>
    buttons.map((button) => {
      return {
        label: button.getAttribute('aria-label') ?? button.textContent?.replace(/\s+/g, ' ').trim() ?? 'unnamed button',
        width: button.offsetWidth,
        height: button.offsetHeight,
      };
    }),
  );
  expect(metrics.length).toBeGreaterThanOrEqual(minimumCount);
  for (const metric of metrics) {
    expect(metric.width, `${metric.label} touch width`).toBeGreaterThanOrEqual(44);
    expect(metric.height, `${metric.label} touch height`).toBeGreaterThanOrEqual(44);
  }
}

async function expectNoHorizontalOverflow(page: Page) {
  const metrics = await page.getByTestId('tablet-screen').evaluate((screen) => {
    const scroll = screen.querySelector<HTMLElement>('[data-testid="mobile-scroll"]');
    const content = screen.querySelector<HTMLElement>('[data-testid="mobile-scroll-content"]');
    if (!scroll || !content) throw new Error('Missing tablet scroll viewport.');
    return {
      screen: screen.scrollWidth - screen.clientWidth,
      scroll: scroll.scrollWidth - scroll.clientWidth,
      content: content.scrollWidth - content.clientWidth,
    };
  });
  expect(metrics.screen).toBeLessThanOrEqual(1);
  expect(metrics.scroll).toBeLessThanOrEqual(1);
  expect(metrics.content).toBeLessThanOrEqual(1);
}

async function expectUnobstructed(locator: Locator) {
  await expect(locator).toBeInViewport();
  const isTopmost = await locator.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
    return hit === element || (hit !== null && element.contains(hit));
  });
  expect(isTopmost, 'control center must be reachable by pointer').toBe(true);
}

async function tabTo(page: Page, locator: Locator) {
  for (let index = 0; index < 16; index += 1) {
    await page.keyboard.press('Tab');
    if (await locator.evaluate((element) => element === document.activeElement)) return;
  }
  throw new Error('Control was not reachable through keyboard focus order.');
}

async function expectHighContrastFocus(locator: Locator) {
  const focus = await locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      outlineWidth: Number.parseFloat(style.outlineWidth),
      outlineStyle: style.outlineStyle,
      boxShadow: style.boxShadow,
    };
  });
  const hasOutline = focus.outlineWidth >= 2 && focus.outlineStyle !== 'none';
  expect(hasOutline || focus.boxShadow !== 'none').toBe(true);
}

async function enterBusinessChallenge(page: Page) {
  await page.goto('/?asr=mock');
  await page.getByLabel('账号').fill('student01');
  await page.getByLabel('密码').fill('123456');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await page.getByRole('button', { name: /八年级上册英语单词/ }).click();
  await page.getByRole('button', { name: '开始第1组' }).click();
  await expect(page.getByTestId('current-ui-id')).toHaveText('UI-09');
}

function watchPageErrors(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.push(message.text());
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  return () => {
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  };
}

for (const device of DEVICES) {
  test(`${device.label} renders all six core screens at the exact tablet preset without overflow`, async ({ page }) => {
    const expectNoErrors = watchPageErrors(page);
    await page.goto('/?review=1');
    await selectDevice(page, device);

    for (const uiId of CORE_UI_IDS) {
      await openUi(page, uiId);
      await expectNoHorizontalOverflow(page);
      await expectVisibleButtonsMeetTouchTarget(page);
    }

    await openUi(page, 'UI-08');
    await expect(page.getByTestId('preview-word')).toHaveCount(30);
    await openUi(page, 'UI-09');
    await expect(page.locator('.tablet-word-card')).toHaveCount(3);
    await expect(page.getByText('离线语音模拟', { exact: true })).toBeVisible();
    await openUi(page, 'UI-17');
    await expect(page.getByTestId('standard-definition')).toHaveText('恐龙');
    await openUi(page, 'UI-18');
    await expect(page.getByTestId('report-completed')).toHaveText('30 / 30');
    expectNoErrors();
  });

  test(`${device.label} keeps root navigation fixed and touch-safe`, async ({ page }) => {
    await page.goto('/?review=1');
    await selectDevice(page, device);

    for (const uiId of ['UI-07', 'UI-20', 'UI-27', 'UI-30']) {
      await openUi(page, uiId);
      const nav = page.getByRole('navigation', { name: '主导航' });
      await expect(nav).toHaveCSS('position', 'absolute');
      const before = await nav.boundingBox();
      expect(before).not.toBeNull();
      await page.getByTestId('mobile-scroll').evaluate((element) => {
        element.scrollTop = Math.min(160, element.scrollHeight - element.clientHeight);
      });
      const after = await nav.boundingBox();
      expect(after).not.toBeNull();
      expect(Math.abs(after!.y - before!.y)).toBeLessThanOrEqual(1);
      for (const name of ['今日', '词库', '进度', '我的']) {
        const button = nav.getByRole('button', { name });
        await expectTouchTarget(button);
        await expectUnobstructed(button);
      }
    }
  });

  test(`${device.label} gives every UI-31 and UI-37 button a real 44px touch target`, async ({ page }) => {
    await page.goto('/?review=1');
    await selectDevice(page, device);
    await openUi(page, 'UI-31');
    await expectVisibleButtonsMeetTouchTarget(page, 5);
    await expectNoHorizontalOverflow(page);
    await openUi(page, 'UI-37');
    await expectVisibleButtonsMeetTouchTarget(page, 7);
    await expectNoHorizontalOverflow(page);
  });

  test(`${device.label} BASE UI-23 and UI-24 keep form state and primary actions clear of the tablet keyboard`, async ({ page }) => {
    const expectNoErrors = watchPageErrors(page);
    await page.goto('/?review=1');
    await selectDevice(page, device);

    await openUi(page, 'UI-23');
    const listName = page.getByLabel('词单名称');
    await listName.fill('课堂重点词');
    await expect(listName).toHaveValue('课堂重点词');
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'true');
    await expect(page.getByTestId('tablet-keyboard')).toBeVisible();
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);

    await page.getByTestId('tablet-keyboard').getByRole('button', { name: '完成', exact: true }).click();
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'false');
    await expect(page.getByTestId('tablet-keyboard')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
    await expect(listName).not.toBeFocused();
    await expect(listName).toHaveValue('课堂重点词');

    await listName.focus();
    await expect(page.getByTestId('tablet-keyboard')).toBeVisible();
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
    await page.getByRole('button', { name: '返回', exact: true }).click();
    await expect(page.getByTestId('current-ui-id')).toHaveText('UI-20');
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'false');
    await expect(page.getByTestId('tablet-keyboard')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
    await openUi(page, 'UI-23');
    await expect(listName).toHaveValue('课堂重点词');

    await openUi(page, 'UI-24');
    const lemma = page.getByLabel('英文单词');
    const definition = page.getByLabel('中文标准义');
    await lemma.fill('harbor');
    await definition.fill('港口');
    await expect(lemma).toHaveValue('harbor');
    await expect(definition).toHaveValue('港口');
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'true');
    await expect(page.getByTestId('tablet-keyboard')).toBeVisible();
    await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);

    await expect.poll(async () => {
      const [scrollBox, keyboardBox] = await Promise.all([
        page.getByTestId('mobile-scroll').boundingBox(),
        page.getByTestId('tablet-keyboard').boundingBox(),
      ]);
      return scrollBox !== null
        && keyboardBox !== null
        && scrollBox.y + scrollBox.height <= keyboardBox.y + 1;
    }, { message: 'scroll viewport must settle above the tablet keyboard' }).toBe(true);

    const saveWord = page.getByRole('button', { name: '保存单词' });
    await saveWord.scrollIntoViewIfNeeded();
    await expectTouchTarget(saveWord);
    const [actionBox, keyboardBox] = await Promise.all([
      saveWord.boundingBox(),
      page.getByTestId('tablet-keyboard').boundingBox(),
    ]);
    expect(actionBox, 'UI-24 primary action must render').not.toBeNull();
    expect(keyboardBox, 'virtual keyboard must render').not.toBeNull();
    expect(actionBox!.y + actionBox!.height, 'UI-24 primary action must stay above the keyboard')
      .toBeLessThanOrEqual(keyboardBox!.y + 1);

    await page.getByRole('button', { name: '返回', exact: true }).click();
    await expect(page.getByTestId('current-ui-id')).toHaveText('UI-20');
    await expect(page.getByTestId('keyboard-dock')).toHaveAttribute('data-visible', 'false');
    await expect(page.getByTestId('tablet-keyboard')).toHaveCount(0);
    await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
    await openUi(page, 'UI-24');
    await expect(lemma).toHaveValue('harbor');
    await expect(definition).toHaveValue('港口');
    expectNoErrors();
  });
}

test('1024x600 scales both frames fully into view and keeps UI-08/UI-09 usable', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/?review=1');

  for (const device of DEVICES) {
    await selectDevice(page, device);
    const frame = await page.getByTestId('tablet-device').boundingBox();
    expect(frame).not.toBeNull();
    expect(frame!.x).toBeGreaterThanOrEqual(0);
    expect(frame!.y).toBeGreaterThanOrEqual(0);
    expect(frame!.x + frame!.width).toBeLessThanOrEqual(1024);
    expect(frame!.y + frame!.height).toBeLessThanOrEqual(600);

    await openUi(page, 'UI-08');
    await expect(page.getByTestId('preview-word')).toHaveCount(30);
    await expectNoHorizontalOverflow(page);

    await openUi(page, 'UI-09');
    const answer = page.getByRole('button', { name: '作答', exact: true });
    const reveal = page.getByRole('button', { name: '不会', exact: true });
    const [answerBox, revealBox] = await Promise.all([answer.boundingBox(), reveal.boundingBox()]);
    expect(answerBox).not.toBeNull();
    expect(revealBox).not.toBeNull();
    const overlaps = !(
      answerBox!.x + answerBox!.width <= revealBox!.x
      || revealBox!.x + revealBox!.width <= answerBox!.x
      || answerBox!.y + answerBox!.height <= revealBox!.y
      || revealBox!.y + revealBox!.height <= answerBox!.y
    );
    expect(overlaps).toBe(false);
    await expectTouchTarget(answer);
    await expectTouchTarget(reveal);
  }
});

for (const viewport of [
  { width: 768, height: 1024 },
  { width: 820, height: 1180 },
  { width: 1024, height: 1366 },
]) {
  test(`${viewport.width}x${viewport.height} portrait replaces the app with the rotate-device instruction`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.getByText('请旋转设备横屏使用', { exact: true })).toBeVisible();
    await expect(page.getByTestId('tablet-screen')).not.toBeVisible();
    await expect(page.locator('.tablet-scale-box')).not.toBeVisible();
  });
}

test('landscape continues to display the tablet scale instead of the portrait instruction', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.goto('/');
  await expect(page.getByTestId('tablet-screen')).toBeVisible();
  await expect(page.locator('.tablet-scale-box')).toBeVisible();
  await expect(page.getByText('请旋转设备横屏使用', { exact: true })).not.toBeVisible();
});

test('the local demo declares an embedded favicon before browser fallback', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('head link[rel~="icon"]')).toHaveAttribute('href', /^data:image\/svg\+xml,/);
});

test('tablet report uses readable labels and icons instead of color-only outcomes', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-18');
  for (const label of ['正确', '错误', '不会']) {
    const outcome = page.locator('.tablet-report-outcome').filter({ hasText: label });
    await expect(outcome).toBeVisible();
    await expect(outcome.locator('svg')).toHaveCount(1);
  }
  const fontSizes = await page.locator('.tablet-report-context dt, .tablet-report-outcome span, .tablet-report-coach span')
    .evaluateAll((elements) => elements.map((element) => Number.parseFloat(getComputedStyle(element).fontSize)));
  expect(fontSizes.length).toBeGreaterThan(0);
  for (const size of fontSizes) expect(size).toBeGreaterThanOrEqual(10);
});

test('reference tokens visibly drive the tablet challenge and standard-answer states', async ({ page }) => {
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
  await expect(page.locator('.challenge-screen')).toHaveCSS('background-color', 'rgb(5, 46, 38)');
  await expect(page.locator('.tablet-word-card--current')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await openUi(page, 'UI-17');
  await expect(page.getByTestId('answer-result-label')).toHaveCSS('color', 'rgb(8, 112, 72)');
});

test('core tablet controls expose touch, focus, and review-interaction states', async ({ page }) => {
  await page.goto('/?review=1');
  const reviewTrigger = page.locator('.review-trigger');
  await expectTouchTarget(reviewTrigger);
  await reviewTrigger.focus();
  await expectHighContrastFocus(reviewTrigger);

  await openUi(page, 'UI-02');
  const login = page.getByRole('button', { name: '登录', exact: true });
  await expectTouchTarget(login);
  await page.getByTestId('screen-focus').focus();
  await tabTo(page, login);
  await expectHighContrastFocus(login);

  await openUi(page, 'UI-09');
  const answer = page.getByRole('button', { name: '作答', exact: true });
  await expectTouchTarget(answer);
  await expect(answer).toBeEnabled();
});

test('rule, help, and reset sheets expose visible keyboard focus on actionable buttons', async ({ page }) => {
  await page.goto('/?review=1');
  const sheets = [
    { uiId: 'UI-25', open: '打开规则审核面板', action: '批准规则' },
    { uiId: 'UI-07', open: '学习说明', action: '关闭学习说明' },
    { uiId: 'UI-34', open: '重置 DEMO', action: '取消' },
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

test('tablet challenge motion stays inside the restrained timing gate', async ({ page }) => {
  await page.goto('/?review=1');
  await openUi(page, 'UI-09');
  const cardMotion = await page.locator('.tablet-word-card').evaluateAll((cards) => cards.map((card) => {
    const style = getComputedStyle(card);
    return {
      transitionMs: style.transitionDuration.split(',').map((duration) => Number.parseFloat(duration) * 1_000),
      opacity: style.opacity,
    };
  }));
  expect(cardMotion).toHaveLength(3);
  expect(cardMotion.map((entry) => entry.opacity)).toEqual(['0.58', '1', '0.58']);
  for (const entry of cardMotion) {
    expect(Math.max(...entry.transitionMs)).toBeGreaterThanOrEqual(180);
    expect(Math.max(...entry.transitionMs)).toBeLessThanOrEqual(240);
  }
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });

  test('disables app-owned tablet card and feedback motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await enterBusinessChallenge(page);
    const cardMotion = await page.locator('.tablet-word-card').evaluateAll((cards) => cards.map((card) => {
      const style = getComputedStyle(card);
      return { animationName: style.animationName, transitionProperty: style.transitionProperty };
    }));
    expect(cardMotion).toHaveLength(3);
    for (const card of cardMotion) {
      expect(card.animationName).toBe('none');
      expect(card.transitionProperty).toBe('none');
    }
    await page.getByRole('button', { name: '作答', exact: true }).click();
    const feedback = page.getByTestId('instant-feedback');
    await expect(feedback).toBeVisible();
    await expect(feedback).toHaveCSS('animation-name', 'none');
    await expect(feedback).toHaveCSS('opacity', '1');
  });
});
