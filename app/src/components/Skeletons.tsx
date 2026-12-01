export function HomeSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="space-y-4">
      <span className="sr-only">{label}</span>
      <div className="rounded-3xl bg-teal-800/15 p-5 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="space-y-2 flex-1">
            <div className="skeleton-shimmer h-5 w-28 rounded-full" />
            <div className="skeleton-shimmer h-6 w-48 rounded-lg" />
          </div>
          <div className="skeleton-shimmer h-9 w-24 rounded-xl" />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div className="skeleton-shimmer h-16 rounded-2xl" />
          <div className="skeleton-shimmer h-16 rounded-2xl" />
        </div>
        <div className="mt-4 space-y-2">
          <div className="skeleton-shimmer h-2.5 w-full rounded-full" />
          <div className="skeleton-shimmer h-12 w-full rounded-xl" />
        </div>
      </div>

      <div className="surface-card space-y-3 p-4">
        <div className="flex items-center justify-between">
          <div className="skeleton-shimmer h-4 w-36 rounded" />
          <div className="skeleton-shimmer h-5 w-20 rounded-full" />
        </div>
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-center justify-between gap-3 py-1.5">
            <div className="flex items-center gap-3">
              <div className="skeleton-shimmer h-9 w-9 rounded-full" />
              <div className="space-y-1.5">
                <div className="skeleton-shimmer h-3.5 w-28 rounded" />
                <div className="skeleton-shimmer h-3 w-20 rounded" />
              </div>
            </div>
            <div className="skeleton-shimmer h-6 w-16 rounded-full" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function CardSkeleton({ label, rows = 3 }: { label: string; rows?: number }) {
  return (
    <div role="status" className="surface-card space-y-4 p-5">
      <span className="sr-only">{label}</span>
      <div className="space-y-2">
        <div className="skeleton-shimmer h-6 w-44 rounded-lg" />
        <div className="skeleton-shimmer h-4 w-64 rounded" />
      </div>
      <div className="space-y-2.5">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="skeleton-shimmer h-12 w-full rounded-xl" />
        ))}
      </div>
    </div>
  );
}

export function StatsSkeleton({ label }: { label: string }) {
  return (
    <div role="status" className="grid grid-cols-2 gap-3">
      <span className="sr-only">{label}</span>
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="surface-card space-y-2.5 p-4">
          <div className="skeleton-shimmer h-3.5 w-24 rounded" />
          <div className="skeleton-shimmer h-7 w-20 rounded-lg" />
          <div className="skeleton-shimmer h-3 w-28 rounded" />
        </div>
      ))}
    </div>
  );
}
