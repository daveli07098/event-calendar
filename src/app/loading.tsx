// Route-level skeleton shown while a page streams in; server component, no client JS.
export default function Loading() {
  return (
    <div
      aria-busy="true"
      className="h-[calc(100dvh-var(--app-nav-h,0px))] animate-pulse space-y-4 p-4"
    >
      <div className="h-8 w-48 rounded-md bg-muted" />
      <div className="h-24 rounded-xl bg-muted" />
      <div className="h-24 rounded-xl bg-muted" />
      <div className="h-24 rounded-xl bg-muted" />
    </div>
  );
}
