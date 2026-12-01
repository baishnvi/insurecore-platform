export interface ReadinessCheck {
  name: string;
  run: () => Promise<{ status: 'ok' | 'fail'; detail?: string }>;
}

const checks: ReadinessCheck[] = [];

/**
 * Dependencies (Postgres, Redis, object storage) register their probes here
 * during later phases. `/ready` fails closed when any registered probe fails.
 */
export function registerReadinessCheck(check: ReadinessCheck): void {
  checks.push(check);
}

export function clearReadinessChecks(): void {
  checks.length = 0;
}

export interface ReadinessResult {
  name: string;
  status: 'ok' | 'fail' | 'skipped';
  detail?: string;
}

export async function runReadinessChecks(): Promise<{
  ready: boolean;
  checks: ReadinessResult[];
}> {
  if (checks.length === 0) {
    return {
      ready: true,
      checks: [{ name: 'core', status: 'ok', detail: 'no external dependencies required yet' }],
    };
  }

  const results = await Promise.all(
    checks.map(async (check): Promise<ReadinessResult> => {
      try {
        const result = await check.run();
        return { name: check.name, status: result.status, detail: result.detail };
      } catch {
        return { name: check.name, status: 'fail', detail: 'probe threw an error' };
      }
    }),
  );

  return { ready: results.every((result) => result.status === 'ok'), checks: results };
}
