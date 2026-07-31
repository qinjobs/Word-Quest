import type { SpeechMode } from './reducer';

export interface SpeechCapabilityCopy {
  label: string;
  description: string;
}

export const SPEECH_CAPABILITY_COPY: Record<SpeechMode, SpeechCapabilityCopy> = {
  hybrid: {
    label: '设备侧离线语音',
    description: '本机中文 ASR 可用，离线时也可语音作答',
  },
  online: {
    label: '在线云端语音',
    description: '需联网；离线时自动降级为中文文字作答',
  },
  offline: {
    label: '离线文字模式',
    description: '设备 ASR 不可用，仅使用中文文字作答',
  },
};
