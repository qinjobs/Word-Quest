export interface BundledFixtureCleanupActions {
  closeServer(): Promise<void>;
  removeOutDir(): Promise<void>;
}

export interface BundledFixtureCleanupContext {
  readonly primaryFailure: unknown;
}

export const cleanupBundledFixture = async (
  actions: BundledFixtureCleanupActions,
  context?: BundledFixtureCleanupContext,
): Promise<void> => {
  const failures: unknown[] = context ? [context.primaryFailure] : [];
  try {
    await actions.closeServer();
  } catch (closeFailure) {
    failures.push(closeFailure);
  }
  try {
    await actions.removeOutDir();
  } catch (removeFailure) {
    failures.push(removeFailure);
  }

  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) {
    throw new AggregateError(
      failures,
      'Web ASR fixture operation and cleanup failures occurred.',
      { cause: failures[0] },
    );
  }
};
