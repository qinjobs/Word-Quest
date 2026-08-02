const PREFIXES = ['我觉得是', '应该是', '意思是', '就是'] as const;
const SUFFIXES = ['啊', '呀', '吧', '呢'] as const;
const PUNCTUATION = /[\s，。！？；：、“”‘’（）【】《》、.,!?;:'"()[\]{}]/gu;

function parseSpeechTranscript(value: string): { core: string; consumedPrefix: boolean } {
  let normalized = value.normalize('NFKC').trim().replace(PUNCTUATION, '');
  const prefix = PREFIXES.find((candidate) => normalized.startsWith(candidate));
  if (prefix) normalized = normalized.slice(prefix.length);

  return { core: normalized, consumedPrefix: Boolean(prefix) };
}

export function normalizeSpeechTranscriptCore(value: string): string {
  return parseSpeechTranscript(value).core;
}

export function normalizeSpeechTranscript(value: string): string {
  const { core, consumedPrefix } = parseSpeechTranscript(value);
  let normalized = core;

  const suffix = consumedPrefix && SUFFIXES.find((candidate) => normalized.endsWith(candidate));
  if (suffix) {
    const base = normalized.slice(0, -suffix.length);
    const baseCodePointCount = [...base].length;
    const canRemoveSuffix = suffix !== '吧' || baseCodePointCount === 0 || baseCodePointCount >= 2;
    // 吧 collides with words such as 酒吧, so preserve a one-code-point base.
    if (canRemoveSuffix) normalized = base;
  }

  return normalized;
}
