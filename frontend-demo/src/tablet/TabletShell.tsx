import {
  type PropsWithChildren,
  useEffect,
  useState,
} from 'react';
import { createPortal } from 'react-dom';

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

const DEVICE_PADDING = 18;
const DEVICE_CHROME = DEVICE_PADDING * 2;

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

export function TabletShell({ children }: PropsWithChildren) {
  const [presetId, setPresetId] = useState<TabletPresetId>('ipad-landscape');
  const preset = PRESETS[presetId];
  const [scale, setScale] = useState(() => getScale(preset));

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
            className="tablet-screen"
            data-device={preset.id}
            data-platform={preset.platform}
            data-testid="tablet-screen"
            style={{ width: preset.width, height: preset.height }}
          >
            {children}
          </div>
        </div>
      </div>
      <p className="tablet-portrait-status" role="status">请旋转设备横屏使用</p>
    </div>,
    document.body,
  );
}
