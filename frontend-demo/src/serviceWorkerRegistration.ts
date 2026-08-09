export interface ServiceWorkerRegistrationDependencies {
  readonly isProduction?: boolean;
  readonly serviceWorker?: {
    register(scriptUrl: string, options: RegistrationOptions): Promise<unknown>;
  };
  readonly baseUrl?: string;
}

const normalizeBaseUrl = (baseUrl: string): string => (
  baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
);

export async function registerAppShell(
  dependencies: ServiceWorkerRegistrationDependencies = {},
): Promise<void> {
  const isProduction = dependencies.isProduction ?? import.meta.env.PROD;
  const serviceWorker = dependencies.serviceWorker ?? (
    typeof navigator === 'undefined' ? undefined : navigator.serviceWorker
  );
  if (!isProduction || !serviceWorker) return;

  const baseUrl = normalizeBaseUrl(dependencies.baseUrl ?? import.meta.env.BASE_URL);
  try {
    await serviceWorker.register(`${baseUrl}sw.js`, { scope: baseUrl });
  } catch {
    console.warn('WORD_QUEST_SERVICE_WORKER_REGISTRATION_FAILED');
  }
}
