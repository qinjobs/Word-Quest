import { describe, expect, it } from 'vitest';
import { normalizeSpeechTranscript, normalizeSpeechTranscriptCore } from './normalizeTranscript';

describe('normalizeSpeechTranscript', () => {
  it.each([
    ['意思是范围。', '范围'],
    ['就是 范围 呀', '范围'],
    ['我觉得是交通工具吧', '交通工具'],
    ['应该是　笔记本呢', '笔记本'],
    ['“意思是范围呀”', '范围'],
    ['意思是ＶＩＰ呀', 'VIP'],
    ['就是就是范围呀呀', '就是范围呀'],
    ['意思是呀', ''],
    ['意思是酒呀', '酒'],
    ['意思是酒吧', '酒吧'],
    ['意思是𠮷吧', '𠮷吧'],
    ['意思是𠮷呀', '𠮷'],
    ['意思是酒啊', '酒'],
  ])('normalizes %s', (input, expected) => {
    expect(normalizeSpeechTranscript(input)).toBe(expected);
  });

  it('does not remove a suffix character from the middle', () => {
    expect(normalizeSpeechTranscript('巴黎呢喃')).toBe('巴黎呢喃');
  });

  it('preserves a suffix-like character without a spoken prefix', () => {
    expect(normalizeSpeechTranscript('酒吧')).toBe('酒吧');
  });

  it('returns punctuation-cleaned NFKC core text before suffix normalization', () => {
    expect(normalizeSpeechTranscriptCore('“意思是ＶＩＰ呀”')).toBe('VIP呀');
  });
});
