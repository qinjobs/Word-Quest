import * as Dialog from '@radix-ui/react-dialog';
import {
  type PropsWithChildren,
  type RefObject,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { useKeyboard } from '../mobile';

export const PRESETS = {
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
} as const;

type TabletPresetId = keyof typeof PRESETS;
type TabletPreset = (typeof PRESETS)[TabletPresetId];
type TabletPortalContextValue = {
  screenRef: RefObject<HTMLDivElement | null>;
  portalContainer: HTMLDivElement | null;
  screenHeight: number;
};
type TabletBottomSheetProps = PropsWithChildren<{
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  snap?: number;
}>;

const DEVICE_PADDING = 18;
const DEVICE_CHROME = DEVICE_PADDING * 2;
const TabletPortalContext = createContext<TabletPortalContextValue | null>(null);

function getScale(preset: TabletPreset) {
  if (typeof window === 'undefined') return 1;

  return Math.max(
    0.25,
    Math.min(
      1,
      (window.innerWidth - 64) / (preset.width + DEVICE_CHROME),
      (window.innerHeight - 92) / (preset.height + DEVICE_CHROME),
    ),
  );
}

function useTabletPortal() {
  const portal = useContext(TabletPortalContext);

  if (!portal) {
    throw new Error('TabletBottomSheet must be used inside TabletShell');
  }

  return portal;
}

function canRestoreFocus(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement
    && element.isConnected
    && element.tabIndex >= 0
    && !element.matches('[disabled], [aria-disabled="true"], [hidden]');
}

export function TabletShell({ children }: PropsWithChildren) {
  const [presetId, setPresetId] = useState<TabletPresetId>('ipad-landscape');
  const preset = PRESETS[presetId];
  const [scale, setScale] = useState(() => getScale(preset));
  const screenRef = useRef<HTMLDivElement | null>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);
  const setScreenRef = useCallback((element: HTMLDivElement | null) => {
    screenRef.current = element;
    setPortalContainer(element);
  }, []);
  const portalContext = useMemo(() => ({
    screenRef,
    portalContainer,
    screenHeight: preset.height,
  }), [portalContainer, preset.height]);

  useEffect(() => {
    const updateScale = () => setScale(getScale(preset));

    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, [preset]);

  if (typeof document === 'undefined') return null;

  const deviceWidth = preset.width + DEVICE_CHROME;
  const deviceHeight = preset.height + DEVICE_CHROME;

  return createPortal(
    <div className="tablet-portal-root">
      <div className="tablet-device-picker" role="group" aria-label="评审设备">
        {Object.values(PRESETS).map((option) => (
          <button
            key={option.id}
            type="button"
            aria-pressed={option.id === presetId}
            onClick={() => setPresetId(option.id)}
          >
            {option.label}
          </button>
        ))}
      </div>
      <div
        className="tablet-scale-box"
        style={{
          width: deviceWidth * scale,
          height: deviceHeight * scale,
        }}
      >
        <div
          className="tablet-device"
          data-device={preset.id}
          data-platform={preset.platform}
          data-testid="tablet-device"
          style={{
            width: deviceWidth,
            height: deviceHeight,
            padding: DEVICE_PADDING,
            transform: `scale(${scale})`,
            transformOrigin: 'top left',
          }}
        >
          <div
            ref={setScreenRef}
            className="tablet-screen"
            data-device={preset.id}
            data-platform={preset.platform}
            data-testid="tablet-screen"
            style={{ width: preset.width, height: preset.height }}
          >
            <TabletPortalContext.Provider value={portalContext}>
              {children}
            </TabletPortalContext.Provider>
          </div>
        </div>
      </div>
      <p className="tablet-portrait-status" role="status">请旋转设备横屏使用</p>
    </div>,
    document.body,
  );
}

export function TabletBottomSheet({
  open,
  onOpenChange,
  title,
  description,
  snap = 0.72,
  children,
}: TabletBottomSheetProps) {
  const portal = useTabletPortal();
  const keyboard = useKeyboard();
  const triggerRef = useRef<Element | null>(null);

  useEffect(() => {
    if (open) keyboard.hide();
  }, [keyboard, open]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) keyboard.hide();
    onOpenChange(nextOpen);
  };
  const safeSnap = Number.isFinite(snap) ? Math.min(1, Math.max(0.25, snap)) : 0.72;
  const maxHeight = Math.max(260, Math.round(portal.screenHeight * safeSnap));

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      {portal.portalContainer ? (
        <Dialog.Portal container={portal.portalContainer}>
          <Dialog.Overlay
            className="sheet-overlay"
            data-testid="sheet-overlay"
            onClick={() => handleOpenChange(false)}
          />
          <Dialog.Content
            className="bottom-sheet"
            data-testid="bottom-sheet"
            style={{ bottom: 0, maxHeight }}
            onOpenAutoFocus={() => {
              triggerRef.current = document.activeElement;
            }}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const trigger = triggerRef.current;
              triggerRef.current = null;
              if (canRestoreFocus(trigger)) trigger.focus({ preventScroll: true });
            }}
          >
            <div className="sheet-handle-zone" aria-hidden="true">
              <div className="sheet-handle" />
            </div>
            <div className="sheet-header">
              <Dialog.Title className="sheet-title">{title}</Dialog.Title>
              {description ? (
                <Dialog.Description className="sheet-description">
                  {description}
                </Dialog.Description>
              ) : null}
            </div>
            <div className="sheet-content">{children}</div>
          </Dialog.Content>
        </Dialog.Portal>
      ) : null}
    </Dialog.Root>
  );
}
