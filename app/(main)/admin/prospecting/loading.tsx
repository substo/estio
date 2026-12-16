export default function Loading() {
  return (
    <div className="px-4 pb-4" aria-busy="true">
      <p className="fm-sr" role="status">Loading prospecting</p>
      <div className="fm-panel" aria-hidden="true" style={{ height: "28rem", opacity: 0.5 }} />
    </div>
  );
}
