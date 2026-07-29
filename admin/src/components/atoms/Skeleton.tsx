export function Skeleton({ lines = 4 }: { lines?: number }) {
  return (
    <div className="skeleton grid gap-px overflow-hidden" aria-label="Loading" aria-busy="true">
      {Array.from({ length: lines }, (_, index) => <span className="block h-15 animate-pulse bg-admin-raised" key={index} />)}
    </div>
  );
}
