import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { pct, winRateColor } from "../lib/format";
import "./AnalyticsTable.css";

/**
 * Wide analytics tables get synchronized scrollbars at the top and bottom.
 */
export function MatrixScroll({ children, label = "Scrollable table" }: { children: ReactNode; label?: string }) {
  const topRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [scrollWidth, setScrollWidth] = useState(0); // 0 = fits, no top bar

  // No dep array: the grid's width changes with the filters, not with anything
  // this component can name. Re-measuring to the same number is a no-op state
  // set, so this settles in one pass rather than looping.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    const measure = () => setScrollWidth(body.scrollWidth > body.clientWidth ? body.scrollWidth : 0);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(body);
    // The box can keep its size while the table inside it grows or shrinks.
    if (body.firstElementChild) ro.observe(body.firstElementChild);
    return () => ro.disconnect();
  });

  // The guard is what stops the pair ping-ponging: assigning scrollLeft fires
  // a scroll event on the target, which syncs straight back.
  const sync = (from: HTMLDivElement | null, to: HTMLDivElement | null) => {
    if (from && to && to.scrollLeft !== from.scrollLeft) to.scrollLeft = from.scrollLeft;
  };

  return (
    <>
      {scrollWidth > 0 && (
        // Purely a duplicate control surface: the grid below is the content.
        <div className="matrix-scroll-top" ref={topRef} aria-hidden="true" tabIndex={-1} onScroll={() => sync(topRef.current, bodyRef.current)}>
          <div style={{ width: scrollWidth }} />
        </div>
      )}
      <div className="matrix-wrap" ref={bodyRef}
        role={scrollWidth > 0 ? "region" : undefined}
        aria-label={scrollWidth > 0 ? label : undefined}
        tabIndex={scrollWidth > 0 ? 0 : undefined}
        onScroll={() => sync(bodyRef.current, topRef.current)}
      >
        {children}
      </div>
    </>
  );
}

export function MatrixWinRateCell({ winRate, games, minGames, label, title, onSelect }: {
  winRate: number | null;
  games: number;
  minGames: number;
  label: string;
  title: string;
  onSelect: () => void;
}) {
  const rate = pct(winRate, 0);
  const smallSample = games < minGames;
  return (
    <td className="matrix-action-cell">
      <button type="button" className={`matrix-win-rate-button${smallSample ? " small-sample" : ""}`}
        aria-label={`Filter to ${label}, ${rate} win rate across ${games} games`}
        style={{ background: winRateColor(winRate, smallSample ? 0.35 : 1) }}
        title={title}
        onClick={onSelect}
      >
        {rate}<span className="n">n={games}</span>
      </button>
    </td>
  );
}

/** Color-scale key for the win-rate matrices: blue low → neutral → red high. */
export function MatrixLegend() {
  return (
    <div className="matrix-legend">
      <span>0%</span>
      <span className="ramp" aria-hidden="true" />
      <span>50%</span>
      <span className="ramp ramp-hi" aria-hidden="true" />
      <span>100% win rate</span>
      <span className="sep">·</span>
      <span>faded = small sample</span>
    </div>
  );
}
