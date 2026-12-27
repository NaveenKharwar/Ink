/**
 * Quiet placeholder shapes for loading states whose layout is known ahead of time.
 * Every skeleton mirrors the exact placement and proportions of the real UI.
 */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden="true" className={`animate-pulse rounded bg-surface-hover motion-reduce:animate-none ${className}`} />;
}

export function AllWritingSkeleton() {
  const rows = [
    { title: "w-3/5", line1: "w-11/12", line2: "w-4/6", meta: "w-24" },
    { title: "w-1/2", line1: "w-full", line2: "w-3/5", meta: "w-28" },
    { title: "w-2/3", line1: "w-10/12", line2: "w-1/2", meta: "w-20" },
    { title: "w-5/12", line1: "w-11/12", line2: "w-3/4", meta: "w-24" }
  ];
  return (
    <div role="status" aria-label="Loading your writing" className="mt-5">
      <div className="-mx-3 flex h-9 items-center border-b border-line/60 px-3">
        <Skeleton className="h-3.5 w-24" />
      </div>
      <div className="mt-1 flex flex-col gap-0.5">
        {rows.map((r, i) => (
          <div key={i} className="-mx-3 px-3 py-3.5">
            <Skeleton className={`h-5 ${r.title}`} />
            <Skeleton className={`mt-2 h-3.5 ${r.line1}`} />
            <Skeleton className={`mt-1.5 h-3.5 ${r.line2}`} />
            <Skeleton className={`mt-2.5 h-3 ${r.meta}`} />
          </div>
        ))}
      </div>
    </div>
  );
}

export function AllWritingSideSkeleton() {
  const widths = ["w-12", "w-16", "w-20", "w-14", "w-14"];
  return (
    <div aria-hidden="true">
      <Skeleton className="aspect-[16/10] w-full rounded-[10px]" />
      <div className="mt-6">
        <Skeleton className="h-3.5 w-14" />
        <div className="mt-2.5 flex flex-col gap-2 border-l border-line pl-4">
          {widths.map((w, i) => (
            <Skeleton key={i} className={`h-3.5 ${w}`} />
          ))}
        </div>
      </div>
    </div>
  );
}

export function PageSkeleton({ label = "Opening" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="w-full px-[var(--page-gutter)] pt-10 pb-16">
      <div className="mx-auto max-w-[640px]">
        <Skeleton className="h-7 w-3/5" />
        <div className="mt-7 flex flex-col gap-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
        </div>
        <div className="mt-6 flex flex-col gap-3">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-10/12" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      </div>
    </div>
  );
}

export function EchoesSkeleton() {
  const widths = [
    { head: "w-40", l1: "w-full", l2: "w-11/12", l3: "w-2/3" },
    { head: "w-36", l1: "w-11/12", l2: "w-full", l3: "w-4/5" },
    { head: "w-32", l1: "w-full", l2: "w-10/12", l3: "w-1/2" }
  ];
  return (
    <div role="status" aria-label="Looking through your writing">
      <div className="flex min-h-11 items-center gap-2.5 px-6">
        <Skeleton className="h-1.5 w-1.5 rounded-full bg-line/80" />
        <Skeleton className="h-3.5 w-16 bg-line/80" />
      </div>
      <div className="flex flex-col gap-6 px-6 pt-3 pb-5">
        {widths.map((w, i) => (
          <div key={i}>
            <Skeleton className={`h-3 bg-line/80 ${w.head}`} />
            <div className="mt-2.5 flex flex-col gap-2">
              <Skeleton className={`h-3.5 bg-line/80 ${w.l1}`} />
              <Skeleton className={`h-3.5 bg-line/80 ${w.l2}`} />
              <Skeleton className={`h-3.5 bg-line/80 ${w.l3}`} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function SidebarSeasonsSkeleton() {
  const widths = ["w-14", "w-20", "w-16", "w-14"];
  return (
    <div role="status" aria-label="Loading your seasons">
      <div className="px-3 pt-1 pb-1.5">
        <Skeleton className="h-3 w-14" />
      </div>
      {widths.map((w, i) => (
        <div key={i} className="flex min-h-11 items-center gap-3 px-3">
          <Skeleton className="h-4 w-4 shrink-0 rounded-full" />
          <Skeleton className={`h-3.5 ${w}`} />
          <Skeleton className="ml-auto h-3 w-3" />
        </div>
      ))}
    </div>
  );
}

/**
 * Quiet placeholder mirroring "Where you left off" on the blank desktop page.
 * Shown only while the initial uncached library fetch is in flight.
 */
export function RecentWritingSkeleton() {
  const groups = [
    { label: "w-14", rows: ["w-4/5", "w-3/5"] },
    { label: "w-16", rows: ["w-2/3"] }
  ];
  return (
    <div role="status" aria-label="Loading recent drafts">
      <div className="px-3 pb-1.5">
        <Skeleton className="h-3.5 w-28" />
      </div>
      <div className="mt-0.5 flex flex-col gap-3.5">
        {groups.map((group, gi) => (
          <div key={gi}>
            <div className="flex items-center gap-3 px-3 py-1.5">
              <Skeleton className="h-4 w-4 shrink-0 rounded-sm" />
              <Skeleton className={`h-3.5 ${group.label}`} />
              <Skeleton className="ml-auto h-3 w-3" />
            </div>
            <div className="mt-0.5 ml-[19px] flex flex-col gap-0.5 border-l border-line pl-2">
              {group.rows.map((width, ri) => (
                <div key={ri} className="flex min-h-8 items-center px-3">
                  <Skeleton className={`h-3.5 ${width}`} />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PicturesControlsSkeleton() {
  return (
    <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap gap-1.5">
        <Skeleton className="h-8 w-14 rounded-full" />
        <Skeleton className="h-8 w-24 rounded-full" />
        <Skeleton className="h-8 w-20 rounded-full" />
        <Skeleton className="h-8 w-16 rounded-full" />
      </div>
      <Skeleton className="h-8 w-32 rounded-md" />
    </div>
  );
}

export function PictureGridSkeleton({
  count = 6,
  minWidth = 140,
  withControls = false
}: {
  count?: number;
  minWidth?: number;
  withControls?: boolean;
}) {
  return (
    <div role="status" aria-label="Loading your files">
      {withControls && <PicturesControlsSkeleton />}
      <div
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${minWidth}px, 1fr))` }}
        className={`${withControls ? "mt-5" : "mt-6"} grid gap-3`}
      >
        {Array.from({ length: count }, (_, i) => (
          <Skeleton key={i} className="aspect-square w-full rounded-md" />
        ))}
      </div>
    </div>
  );
}

export function PictureListSkeleton() {
  const rows = ["w-28", "w-32", "w-24", "w-36"];
  return (
    <div role="status" aria-label="Loading your files">
      <PicturesControlsSkeleton />
      <div className="mt-5">
        <div className="mb-2 border-b border-line pb-1.5">
          <Skeleton className="h-3.5 w-14" />
        </div>
        <div className="flex flex-col gap-1">
          {rows.map((w, i) => (
            <div key={i} className="-mx-3 flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex items-center gap-3">
                <Skeleton className="h-14 w-14 shrink-0 rounded-md" />
                <div>
                  <Skeleton className={`h-3.5 ${w}`} />
                  <Skeleton className="mt-2 h-3 w-36" />
                </div>
              </div>
              <Skeleton className="h-4 w-4 rounded" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
