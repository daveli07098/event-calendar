// Calendar shell skeleton (header bar + grid); server component, no client JS.
export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="flex h-[calc(100dvh-var(--app-nav-h,0px))] animate-pulse flex-col gap-2 p-2"
    >
      <div className="h-10 shrink-0 rounded-md bg-muted" />
      <div className="grid flex-1 grid-cols-7 grid-rows-5 gap-px">
        {Array.from({ length: 35 }, (_, i) => (
          <div key={i} className="rounded-sm bg-muted/60" />
        ))}
      </div>
    </div>
  );
}
