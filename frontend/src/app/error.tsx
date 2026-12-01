'use client';

export default function ErrorBoundary({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="grid min-h-screen place-items-center px-6">
      <div className="max-w-md text-center">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-amber-400">
          Unexpected error
        </p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">Something went wrong</h1>
        <p className="mt-3 text-sm leading-6 text-sand-400">
          The error has been logged with a correlation ID. No sensitive details are shown here.
        </p>
        <button
          type="button"
          onClick={reset}
          className="mt-8 rounded-full bg-mint-400 px-5 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
        >
          Try again
        </button>
      </div>
    </main>
  );
}
