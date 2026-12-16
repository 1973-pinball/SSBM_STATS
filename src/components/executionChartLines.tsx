import { useState } from "react";
import { Line } from "recharts";

export interface ExecutionChartLine {
  key: string;
  label: string;
  color: string;
  kind: "mine" | "opponent" | "reference";
  dash?: string;
  connectNulls?: boolean;
}

export function useChartEmphasis(lines: ExecutionChartLine[]) {
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const candidate = hovered ?? focused;
  return { active: lines.some(line => line.key === candidate) ? candidate : null, setHovered, setFocused };
}

function chartLineAppearance(line: ExecutionChartLine, active: string | null) {
  const emphasized = active === line.key;
  return {
    strokeWidth: emphasized ? 3.5 : line.kind === "mine" ? 3 : line.kind === "opponent" ? 1.75 : 1.25,
    strokeOpacity: active ? (emphasized ? 1 : 0.2) : line.kind === "mine" ? 1 : line.kind === "opponent" ? 0.8 : 0.6,
  };
}

export function renderChartLines(lines: ExecutionChartLine[], active: string | null) {
  // Explicit layers keep local trends above references that load asynchronously.
  return lines.map(line => <Line
    key={line.key}
    type={line.kind === "reference" ? "linear" : "monotone"}
    dataKey={line.key}
    name={line.label}
    stroke={line.color}
    zIndex={line.kind === "mine" ? 420 : line.kind === "opponent" ? 410 : 400}
    {...chartLineAppearance(line, active)}
    strokeDasharray={line.dash}
    dot={false}
    activeDot={line.kind === "reference" ? false : undefined}
    isAnimationActive={line.kind === "reference" ? false : undefined}
    connectNulls={line.connectNulls}
  />);
}
