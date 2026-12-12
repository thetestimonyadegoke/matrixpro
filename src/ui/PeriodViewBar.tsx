import React from "react";
import { PeriodViewSettings } from "../settings/settings";

export const PERIOD_VIEW_BAR_HEIGHT = 34;

export interface PeriodViewBarProps {
  settings: PeriodViewSettings;
  onPersistProperty: (objectName: string, propertyName: string, value: any) => void;
}

const VIEWS: { value: PeriodViewSettings["view"]; label: string }[] = [
  { value: "quarters", label: "Quarters & FY" },
  { value: "months", label: "Monthly" },
  { value: "full", label: "All Periods" },
  { value: "fy", label: "FY Only" },
];

const shell: React.CSSProperties = {
  height: PERIOD_VIEW_BAR_HEIGHT,
  boxSizing: "border-box",
  display: "flex",
  alignItems: "center",
  gap: 14,
  padding: "0 10px",
  fontSize: 11,
  color: "var(--mx-text-secondary, #475569)",
  borderBottom: "1px solid rgba(15,23,42,0.08)",
  whiteSpace: "nowrap",
  overflowX: "auto",
  overflowY: "hidden",
};
const group: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 6 };
const segmented: React.CSSProperties = {
  display: "inline-flex",
  border: "1px solid rgba(15,23,42,0.14)",
  borderRadius: 6,
  overflow: "hidden",
};
const segment = (active: boolean): React.CSSProperties => ({
  border: "none",
  padding: "3px 9px",
  fontSize: 11,
  cursor: "pointer",
  background: active ? "var(--mx-accent, #2563eb)" : "transparent",
  color: active ? "#fff" : "inherit",
  fontWeight: active ? 600 : 400,
});
const check: React.CSSProperties = { display: "inline-flex", alignItems: "center", gap: 5, cursor: "pointer" };

/**
 * The PG App's Income Statement controls: View (Quarters & FY | Monthly | All Periods | FY Only),
 * Year-to-date with Start / End placement, Budget & Var ($) and Var (%). Readers change them for
 * their session only; authors save them with the report.
 */
export const PeriodViewBar: React.FC<PeriodViewBarProps> = ({ settings, onPersistProperty }) => {
  return (
    <div className="mx-period-view-bar" style={shell} role="toolbar" aria-label="Period view">
      <span style={group}>
        <span>View:</span>
        <span style={segmented}>
          {VIEWS.map(v => (
            <button key={v.value} type="button" style={segment(settings.view === v.value)} aria-pressed={settings.view === v.value}
              onClick={() => onPersistProperty("periodView", "view", v.value)}>
              {v.label}
            </button>
          ))}
        </span>
      </span>
      <span style={group}>
        <label style={check}>
          <input type="checkbox" checked={settings.showYtd} onChange={e => onPersistProperty("periodView", "showYtd", e.target.checked)} />
          <span>Year-to-Date (YTD)</span>
        </label>
        {settings.showYtd && (
          <span style={segmented}>
            <button type="button" style={segment(settings.ytdPosition === "start")} aria-pressed={settings.ytdPosition === "start"}
              title="Place YTD at the beginning of the statement" onClick={() => onPersistProperty("periodView", "ytdPosition", "start")}>Start</button>
            <button type="button" style={segment(settings.ytdPosition === "end")} aria-pressed={settings.ytdPosition === "end"}
              title="Place YTD before FY at the end" onClick={() => onPersistProperty("periodView", "ytdPosition", "end")}>End</button>
          </span>
        )}
      </span>
      <label style={check}>
        <input type="checkbox" checked={settings.showBudget} onChange={e => onPersistProperty("periodView", "showBudget", e.target.checked)} />
        <span>Budget &amp; Var ($)</span>
      </label>
      <label style={check}>
        <input type="checkbox" checked={settings.showVariancePct} onChange={e => onPersistProperty("periodView", "showVariancePct", e.target.checked)} />
        <span>Var (%)</span>
      </label>
    </div>
  );
};
