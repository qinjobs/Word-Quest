/** @vitest-environment jsdom */

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
// @ts-expect-error This test runs in Vitest's Node process; the browser app intentionally omits Node typings.
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Prototype from '../Prototype';
import { MobileRuntime } from '../mobile';
import { PRESETS, TabletShell } from './TabletShell';

const originalInnerWidth = window.innerWidth;
const originalInnerHeight = window.innerHeight;

function setViewport(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height });
}

afterEach(() => {
  cleanup();
  setViewport(originalInnerWidth, originalInnerHeight);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('TabletShell', () => {
  it('portals the default iPad landscape screen to document.body', () => {
    setViewport(1400, 1000);
    const { container } = render(
      <TabletShell><span data-testid="persistent-child">课程内容</span></TabletShell>,
    );

    const tabletScreen = screen.getByTestId('tablet-screen');

    expect(PRESETS).toEqual({
      'ipad-landscape': {
        id: 'ipad-landscape',
        label: 'iPad Landscape',
        platform: 'ios',
        width: 1180,
        height: 820,
      },
      'android-tablet': {
        id: 'android-tablet',
        label: 'Android Tablet',
        platform: 'android',
        width: 1280,
        height: 800,
      },
    });
    expect(tabletScreen.getAttribute('data-device')).toBe('ipad-landscape');
    expect(tabletScreen.getAttribute('data-platform')).toBe('ios');
    expect(tabletScreen.style.width).toBe('1180px');
    expect(tabletScreen.style.height).toBe('820px');
    expect(document.body.querySelector('.tablet-portal-root')?.contains(tabletScreen)).toBe(true);
    expect(container.contains(tabletScreen)).toBe(false);
  });

  it('switches presets without remounting its child DOM node', () => {
    setViewport(1600, 1100);
    render(
      <TabletShell><span data-testid="persistent-child">课程内容</span></TabletShell>,
    );

    const group = screen.getByRole('group', { name: '评审设备' });
    const ipadButton = screen.getByRole('button', { name: 'iPad Landscape' });
    const androidButton = screen.getByRole('button', { name: 'Android Tablet' });
    const childBeforeSwitch = screen.getByTestId('persistent-child');

    expect(group.contains(ipadButton)).toBe(true);
    expect(ipadButton.getAttribute('aria-pressed')).toBe('true');
    expect(androidButton.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(androidButton);

    const tabletScreen = screen.getByTestId('tablet-screen');
    expect(tabletScreen.getAttribute('data-device')).toBe('android-tablet');
    expect(tabletScreen.getAttribute('data-platform')).toBe('android');
    expect(tabletScreen.style.width).toBe('1280px');
    expect(tabletScreen.style.height).toBe('800px');
    expect(ipadButton.getAttribute('aria-pressed')).toBe('false');
    expect(androidButton.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('persistent-child')).toBe(childBeforeSwitch);
  });

  it('recalculates scale on resize and removes the listener on unmount', () => {
    setViewport(1400, 1000);
    const addEventListener = vi.spyOn(window, 'addEventListener');
    const removeEventListener = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<TabletShell><span>课程内容</span></TabletShell>);
    const device = screen.getByTestId('tablet-device');

    expect(device.style.width).toBe('1216px');
    expect(device.style.height).toBe('856px');
    expect(device.style.padding).toBe('18px');
    expect(device.style.transform).toBe('scale(1)');
    expect(device.style.transformOrigin).toBe('top left');

    act(() => {
      setViewport(700, 500);
      window.dispatchEvent(new Event('resize'));
    });

    const expectedScale = Math.min(1, (700 - 64) / (1180 + 36), (500 - 92) / (820 + 36));
    expect(device.style.transform).toBe(`scale(${expectedScale})`);

    const resizeHandler = addEventListener.mock.calls.find(([eventName]) => eventName === 'resize')?.[1];
    expect(resizeHandler).toEqual(expect.any(Function));

    unmount();

    expect(removeEventListener).toHaveBeenCalledWith('resize', resizeHandler);
  });

  it('never scales below one quarter', () => {
    setViewport(200, 160);
    render(<TabletShell><span>课程内容</span></TabletShell>);

    expect(screen.getByTestId('tablet-device').style.transform).toBe('scale(0.25)');
  });

  it('renders the portrait fallback hooks used by the responsive CSS contract', () => {
    render(<TabletShell><span>课程内容</span></TabletShell>);

    const portraitStatus = screen.getByRole('status');
    expect(portraitStatus.textContent).toContain('请旋转设备横屏使用');
    expect(portraitStatus.classList.contains('tablet-portrait-status')).toBe(true);
    expect(screen.getByTestId('tablet-screen').classList.contains('tablet-screen')).toBe(true);
  });
});

describe('tablet review integration', () => {
  it('moves Prototype app-owned content into the tablet portal', () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    render(
      <MobileRuntime>
        <Prototype />
      </MobileRuntime>,
    );

    const tabletScreen = screen.getByTestId('tablet-screen');
    expect(tabletScreen.contains(screen.getByTestId('screen-focus'))).toBe(true);
    expect(tabletScreen.querySelector('.word-quest-app')).not.toBeNull();
  });

  it('opens and closes the help sheet inside the tablet screen', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    render(
      <MobileRuntime>
        <Prototype />
      </MobileRuntime>,
    );

    fireEvent.click(screen.getByRole('button', { name: '学习说明' }));

    const tabletScreen = screen.getByTestId('tablet-screen');
    const phoneStage = document.querySelector('.phone-stage');
    const sheet = await screen.findByTestId('bottom-sheet');
    const overlay = screen.getByTestId('sheet-overlay');

    expect(tabletScreen.contains(sheet)).toBe(true);
    expect(tabletScreen.contains(overlay)).toBe(true);
    expect(phoneStage?.contains(sheet)).toBe(false);
    expect(phoneStage?.contains(overlay)).toBe(false);
    expect(screen.getByRole('dialog', { name: '学习说明' })).toBe(sheet);
    expect(sheet.textContent).toContain('UI-01 · 应用启动与会话恢复');

    fireEvent.click(overlay);

    await waitFor(() => expect(screen.queryByTestId('bottom-sheet')).toBeNull());
    expect(screen.queryByTestId('sheet-overlay')).toBeNull();
  });

  it('restores focus to the help trigger after Escape closes the sheet', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const user = userEvent.setup();

    render(
      <MobileRuntime>
        <Prototype />
      </MobileRuntime>,
    );

    const trigger = screen.getByRole('button', { name: '学习说明' });
    await user.click(trigger);
    await screen.findByRole('dialog', { name: '学习说明' });
    expect(document.activeElement).not.toBe(trigger);

    await user.keyboard('{Escape}');

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '学习说明' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('restores focus to the help trigger after an overlay click closes the sheet', async () => {
    vi.stubGlobal('ResizeObserver', class {
      observe() {}
      disconnect() {}
    });
    vi.stubGlobal('requestAnimationFrame', vi.fn(() => 1));
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const user = userEvent.setup();

    render(
      <MobileRuntime>
        <Prototype />
      </MobileRuntime>,
    );

    const trigger = screen.getByRole('button', { name: '学习说明' });
    await user.click(trigger);
    await screen.findByRole('dialog', { name: '学习说明' });
    expect(document.activeElement).not.toBe(trigger);

    await user.click(screen.getByTestId('sheet-overlay'));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: '学习说明' })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it('defines the fixed landscape shell and all-portrait fallback CSS', () => {
    const css = readFileSync('src/prototype.css', 'utf8').replace(/\s+/g, ' ');

    expect(css).toMatch(/\.tablet-portal-root \{[^}]*position: fixed;[^}]*inset: 0;/);
    expect(css).toMatch(/\.phone-stage \{[^}]*display: none;/);
    expect(css).toContain('@media (orientation: portrait)');
    expect(css).not.toContain('@media (orientation: portrait) and (max-width: 900px)');
    expect(css).toMatch(/\.tablet-screen[^{}]*\{[^}]*display: none;/);
    expect(css).toMatch(/\.tablet-portrait-status[^{}]*\{[^}]*display: grid;/);
    expect(css).toMatch(/\.tablet-device-picker button \{[^}]*min-height: 44px;/);
  });
});
