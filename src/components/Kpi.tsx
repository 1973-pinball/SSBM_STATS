interface Props {
  label: string;
  value: string;
  context?: string;
  delta?: string | null;
  deltaDir?: "up" | "down" | "flat";
  accent?: "gold";
}

export function Kpi({ label, value, context, delta, deltaDir, accent }: Props) {
  return (
    <div className="kpi">
      <div className="label">{label}</div>
      <div className={`value ${accent ?? ""}`}>{value}</div>
      {context && <div className="delta kpi-context">{context}</div>}
      {delta ? <div className={`delta ${deltaDir === "up" ? "up" : deltaDir === "down" ? "down" : ""}`}>{delta}</div> : null}
    </div>
  );
}
