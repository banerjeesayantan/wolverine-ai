export default function WolverineLoading() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading your financial workspace"
      className="animate-pulse py-6"
    >
      <span className="sr-only">Loading your financial workspace…</span>
      <div className="mb-8 border-b border-ink-600 pb-5">
        <div className="h-7 w-56 rounded bg-ink-700" />
        <div className="mt-3 h-4 max-w-lg rounded bg-ink-700" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, index) => (
          <div
            key={index}
            className="h-24 rounded border border-ink-700 bg-ink-800/60"
          />
        ))}
      </div>
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <div className="h-64 rounded border border-ink-700 bg-ink-800/60" />
        <div className="h-64 rounded border border-ink-700 bg-ink-800/60" />
      </div>
    </div>
  );
}
