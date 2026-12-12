import { PeriodViewSettings } from "../settings/settings";

/**
 * Period view: for statements whose columns are periods (Jan..Dec, Q1..Q4, YTD, FY), choose which
 * periods show, where YTD goes, and whether budget / variance columns show. Mirrors the PG App's
 * Income Statement: Quarters & FY = Q1-Q4 + FY; Monthly = Jan-Dec; All periods = each quarter after
 * its months, then FY; FY only = FY. YTD, when on, goes first ("start") or after the periods and
 * before FY ("end"). Columns that are not periods are left alone.
 */
export type PeriodKind = "month" | "quarter" | "ytd" | "fy" | "other";

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FULL_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

export function periodKind(label: unknown): PeriodKind {
  const text = String(label ?? "").trim().toLowerCase();
  if (!text) return "other";
  if (/^q[1-4]$/.test(text)) return "quarter";
  if (text === "ytd" || text === "year to date" || text === "year-to-date") return "ytd";
  if (text === "fy" || text === "full year") return "fy";
  if (/^(0?[1-9]|1[0-2])$/.test(text)) return "month";
  if (MONTHS.includes(text) || FULL_MONTHS.includes(text)) return "month";
  return "other";
}

const VISIBLE_KINDS: Record<PeriodViewSettings["view"], PeriodKind[]> = {
  quarters: ["quarter", "ytd", "fy", "other"],
  months: ["month", "ytd", "other"],
  full: ["month", "quarter", "ytd", "fy", "other"],
  fy: ["ytd", "fy", "other"],
};

function parseNames(json: string | undefined): Set<string> {
  try {
    const parsed = JSON.parse(json || "[]");
    return new Set(Array.isArray(parsed) ? parsed.map(n => String(n).trim().toLowerCase()).filter(Boolean) : []);
  } catch {
    return new Set();
  }
}

type PeriodColumn = { col: { label?: string; path?: unknown[] }; measure: { name: string } };

/** The period a grid column belongs to: its own label, or its last path part. */
export function columnPeriodKind(gc: PeriodColumn): PeriodKind {
  const path = gc.col.path || [];
  return periodKind(path.length > 0 ? path[path.length - 1] : gc.col.label);
}

export function applyPeriodView<T extends PeriodColumn>(columns: T[], view: PeriodViewSettings | undefined): T[] {
  if (!view || !view.enabled) return columns;
  const budgetNames = parseNames(view.budgetMeasures);
  const pctNames = parseNames(view.variancePctMeasures);
  const visible = new Set<PeriodKind>(VISIBLE_KINDS[view.view] || VISIBLE_KINDS.quarters);
  if (!view.showYtd) visible.delete("ytd");

  const kept = columns.filter(gc => {
    const name = String(gc.measure?.name ?? "").trim().toLowerCase();
    if (!view.showBudget && budgetNames.has(name)) return false;
    if (!view.showVariancePct && pctNames.has(name)) return false;
    return visible.has(columnPeriodKind(gc));
  });

  const ytd = kept.filter(gc => columnPeriodKind(gc) === "ytd");
  if (ytd.length === 0) return kept;
  const rest = kept.filter(gc => columnPeriodKind(gc) !== "ytd");
  if (view.ytdPosition === "start") return [...ytd, ...rest];
  const firstFy = rest.findIndex(gc => columnPeriodKind(gc) === "fy");
  if (firstFy < 0) return [...rest, ...ytd];
  return [...rest.slice(0, firstFy), ...ytd, ...rest.slice(firstFy)];
}
