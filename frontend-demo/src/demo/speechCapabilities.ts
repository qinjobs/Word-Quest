import type { SpeechMode } from './reducer';

export interface SpeechCapabilityCopy {
  label: string;
  description: string;
}

export const SPEECH_CAPABILITY_COPY: Record<SpeechMode, SpeechCapabilityCopy> = {
  offline: {
    label: '设备侧离线语音',
    description: '正式版由 sherpa-onnx 设备侧离线识别；浏览器评审版为确定性 Mock，不请求麦克风或网络。',
  },
};
