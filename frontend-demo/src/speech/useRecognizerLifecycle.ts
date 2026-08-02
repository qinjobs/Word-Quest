import { useEffect, useState } from 'react';
import type { OfflineSpeechRecognizer } from './contract';

function reportDisposeFailure(): void {
  console.error('Offline speech recognizer cleanup failed.');
}

function disposeRecognizer(recognizer: OfflineSpeechRecognizer): void {
  try {
    void Promise.resolve(recognizer.dispose()).catch(reportDisposeFailure);
  } catch {
    reportDisposeFailure();
  }
}

export function useRecognizerLifecycle(
  createRecognizer: () => OfflineSpeechRecognizer,
): OfflineSpeechRecognizer | null {
  const [recognizer, setRecognizer] = useState<OfflineSpeechRecognizer | null>(null);

  useEffect(() => {
    const currentRecognizer = createRecognizer();
    setRecognizer(currentRecognizer);

    return () => {
      setRecognizer((activeRecognizer) => (
        activeRecognizer === currentRecognizer ? null : activeRecognizer
      ));
      disposeRecognizer(currentRecognizer);
    };
  }, [createRecognizer]);

  return recognizer;
}
