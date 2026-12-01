import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center px-6">
      <div className="max-w-md text-center">
        <p className="font-mono text-xs uppercase tracking-[0.25em] text-mint-400">404</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">This page is not covered</h1>
        <p className="mt-3 text-sm leading-6 text-sand-400">
          The page you requested does not exist. Return to the InsureCore overview to continue.
        </p>
        <Link
          href="/"
          className="mt-8 inline-block rounded-full bg-mint-400 px-5 py-2.5 text-sm font-semibold text-ink-950 transition hover:bg-mint-300"
        >
          Back to overview
        </Link>
      </div>
    </main>
  );
}
