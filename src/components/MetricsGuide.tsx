import { Dialog } from "./Dialog";
// Shared with scripts/render-seo-pages.mjs, which renders these same definitions
// as the static /metrics page. See that module for why it is plain .mjs.
import { SECTIONS } from "../../scripts/lib/metrics-data.mjs";

interface Props {
  onClose: () => void;
}

export function MetricsGuide({ onClose }: Props) {
  return (
    <Dialog title="Metrics guide" onClose={onClose}>
      {SECTIONS.map((s) => (
        <details className="metric-guide-section" key={s.title}>
          <summary>
            <span>{s.title}</span>
            <span className="metric-guide-chevron" aria-hidden="true">⌄</span>
          </summary>
          <dl>
            {s.items.map((it) => (
              <div key={it.term} className="metric-def">
                <dt>{it.term}</dt>
                <dd>{it.def}</dd>
              </div>
            ))}
          </dl>
        </details>
      ))}
      <p className="hint">
        Neutral and punish metrics come from slippi-js conversion detection over the replay's frame data; they exist only
        for games where that data is present.
      </p>
    </Dialog>
  );
}
