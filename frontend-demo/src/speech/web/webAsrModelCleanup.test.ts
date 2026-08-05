import { describe, expect, it, vi } from 'vitest';
import { cleanupBundledFixture } from '../../../tests/web-asr-model-cleanup';

describe('web ASR bundled fixture cleanup', () => {
  it('attempts outDir removal when preview close fails', async () => {
    const closeFailure = new Error('preview close failed');
    const closeServer = vi.fn(async () => { throw closeFailure; });
    const removeOutDir = vi.fn(async () => undefined);

    await expect(cleanupBundledFixture({ closeServer, removeOutDir }))
      .rejects.toBe(closeFailure);
    expect(closeServer).toHaveBeenCalledOnce();
    expect(removeOutDir).toHaveBeenCalledOnce();
  });

  it('aggregates preview close and outDir removal failures in order', async () => {
    const closeFailure = new Error('preview close failed');
    const removeFailure = new Error('outDir removal failed');
    const closeServer = vi.fn(async () => { throw closeFailure; });
    const removeOutDir = vi.fn(async () => { throw removeFailure; });

    const failure = await cleanupBundledFixture({ closeServer, removeOutDir })
      .then(() => undefined, (cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([closeFailure, removeFailure]);
    expect((failure as AggregateError).cause).toBe(closeFailure);
    expect(closeServer).toHaveBeenCalledOnce();
    expect(removeOutDir).toHaveBeenCalledOnce();
  });

  it('preserves a primary failure while attempting both cleanup actions', async () => {
    const primaryFailure = new Error('preview startup failed');
    const closeFailure = new Error('preview close failed');
    const removeFailure = new Error('outDir removal failed');
    const closeServer = vi.fn(async () => { throw closeFailure; });
    const removeOutDir = vi.fn(async () => { throw removeFailure; });

    const failure = await cleanupBundledFixture(
      { closeServer, removeOutDir },
      { primaryFailure },
    ).then(() => undefined, (cause: unknown) => cause);

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([
      primaryFailure,
      closeFailure,
      removeFailure,
    ]);
    expect((failure as AggregateError).cause).toBe(primaryFailure);
    expect(closeServer).toHaveBeenCalledOnce();
    expect(removeOutDir).toHaveBeenCalledOnce();
  });
});
