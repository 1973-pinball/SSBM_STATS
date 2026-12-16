export function PublicDatasetNotice({ label, loading, onRetry }: {
  label: string;
  loading: boolean;
  onRetry: () => void;
}) {
  if (loading) return <p className="empty-note" role="status">Loading {label}…</p>;
  return (
    <div className="empty-note" role="status">
      <p>Couldn’t load {label}. Open this view online to make its snapshot available offline.</p>
      <button type="button" className="ghost" onClick={onRetry}>Retry</button>
    </div>
  );
}
