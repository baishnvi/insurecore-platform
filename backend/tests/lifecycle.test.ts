import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearShutdownHooks, onShutdown, runShutdownHooks } from '../src/lifecycle.js';

describe('shutdown hooks', () => {
  afterEach(() => clearShutdownHooks());

  it('runs registered hooks in reverse order', async () => {
    const order: string[] = [];
    onShutdown({ name: 'database', run: () => void order.push('database') });
    onShutdown({ name: 'redis', run: async () => void order.push('redis') });

    await runShutdownHooks();

    expect(order).toEqual(['redis', 'database']);
  });

  it('continues closing resources when one hook fails', async () => {
    const closed = vi.fn();
    onShutdown({
      name: 'broken',
      run: () => {
        throw new Error('close failed');
      },
    });
    onShutdown({ name: 'queue', run: closed });

    await expect(runShutdownHooks()).resolves.toBeUndefined();
    expect(closed).toHaveBeenCalledOnce();
  });
});
