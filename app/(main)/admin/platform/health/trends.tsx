import { day, interval, type Point } from "@/lib/platform-health/report";
import styles from "./health.module.css";

export function bytes(n: number) {
  const size = Math.abs(n);
  return size >= 2 ** 30
    ? (n / 2 ** 30).toFixed(2) + " GiB"
    : size >= 2 ** 20
      ? (n / 2 ** 20).toFixed(1) + " MiB"
      : Math.round(n / 1024) + " KiB";
}
export function time(t?: string | number | null) {
  return t ? new Date(t).toISOString().slice(0, 16).replace("T", " ") : "No evidence";
}
const ranges = { "1h": day / 24, "24h": day, "7d": 7 * day };
const metrics: [keyof Point, string, ((n: number) => string)?][] = [
  ["cpu", "CPU", (v) => v + "%"],
  ["ram", "Memory", bytes],
  ["disk", "Disk used", bytes],
  ["db", "Database", bytes],
  ["load", "Load"],
  ["swap", "Swap", bytes],
  ["heap", "Serving web heap", (v) => v + " MiB"],
  ["connections", "Connections"],
  ["active", "Active queries"],
  ["waits", "Waiting"],
  ["reads", "Blocks read"],
  ["errors", "Log errors"],
  ["restarts", "Restarts"],
  ["estio", "Estio failures"],
  ["substo", "Substo failures"],
];
function line(
  rows: Point[],
  key: keyof Point,
  from: number,
  span: number,
  format: (n: number) => string = String,
) {
  const values = rows.flatMap((p) => (p[key] === null ? [] : [p[key]]));
  if (!values.length) return <small>No readings</small>;
  const min = Math.min(...values),
    max = Math.max(...values);
  const delta = values.at(-1)! - values[0];
  let prev = 0;
  const path = rows
    .map((p) => {
      const v = p[key];
      if (v === null) {
        prev = 0;
        return "";
      }
      const move = p.at - prev > interval * 1.6;
      prev = p.at;
      return (
        (move ? "M" : "L") +
        (((p.at - from) * 240) / span).toFixed(1) +
        " " +
        (max === min ? 17 : 31 - ((v - min) * 28) / (max - min)).toFixed(1) +
        (move ? "h.1" : "")
      );
    })
    .join("");
  return (
    <>
      <svg viewBox="0 0 241 34" preserveAspectRatio="none" aria-hidden="true">
        <path
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <small>
        {values.length === 1 ? (
          "First sample"
        ) : (
          <>
            Low {format(min)} · High {format(max)} · Change {delta > 0 ? "+" : ""}
            {format(Number(delta.toFixed(2)))}
          </>
        )}
      </small>
    </>
  );
}
export function Trends({ points, range, now }: { points: Point[]; range?: string; now: number }) {
  const active = range === "1h" || range === "7d" ? range : "24h";
  const span = ranges[active],
    from = now - span;
  const rows = points.filter((p) => p.at >= from && p.at <= now);
  const gaps = rows.filter((p, i) => i && p.at - rows[i - 1].at > interval * 1.6);
  const tiles = metrics.map(([key, label, format]) => {
    const v = rows.at(-1)?.[key];
    return (
      <div key={key}>
        <span>{label}</span>
        <b>{v == null ? "—" : (format ?? String)(v)}</b>
        {line(rows, key, from, span, format)}
      </div>
    );
  });
  return (
    <section id="trends" className={styles.card}>
      <div className={styles.row}>
        <h2>Trends</h2>
        <nav aria-label="History range">
          {Object.keys(ranges).map((r) => (
            <a key={r} href={"?range=" + r + "#trends"} aria-current={r === active ? "true" : undefined}>
              {r}
            </a>
          ))}
        </nav>
      </div>
      <p>
        {rows.length} samples · Every 5 min · {time(from)} to {time(now)} UTC
      </p>
      {!!gaps.length && (
        <p>
          {gaps.length} gaps. Last gap ended at {time(gaps.at(-1)?.at)} UTC.
        </p>
      )}
      {rows.length ? (
        <>
          <div className={styles.tiles}>{tiles.slice(0, 4)}</div>
          <details>
            <summary>More trends and service failures</summary>
            <p>
              Changes use the first and last readings available. Site failures combine failed probes and request
              error markers. Gaps have no line.
            </p>
            <div className={styles.tiles}>{tiles.slice(4)}</div>
          </details>
        </>
      ) : (
        <p>No samples in this range. Check the last report or select a longer range.</p>
      )}
    </section>
  );
}
