import { applyPeriodView, periodKind } from "../model/periodView";
import { defaultSettings, PeriodViewSettings } from "../settings/settings";
import { withNegativeStyle } from "../ui/Cell";

const PERIODS = ["Jan", "Feb", "Mar", "Q1", "Apr", "May", "Jun", "Q2", "Jul", "Aug", "Sep", "Q3", "Oct", "Nov", "Dec", "Q4", "YTD", "FY"];
const MEASURES = ["Actual", "Budget", "Variance", "Variance %"];
const grid = PERIODS.flatMap(p => MEASURES.map(m => ({ col: { label: p, path: [p] }, measure: { name: m } })));
const view = (patch: Partial<PeriodViewSettings>): PeriodViewSettings => ({
  ...defaultSettings.periodView,
  enabled: true,
  budgetMeasures: JSON.stringify(["Budget", "Variance"]),
  variancePctMeasures: JSON.stringify(["Variance %"]),
  ...patch,
});
const periods = (cols: typeof grid) => Array.from(new Set(cols.map(c => c.col.label)));

describe("period view (PG App Income Statement layout)", () => {
  it("classifies period labels", () => {
    expect(["Jan", "january", "01", "12"].map(periodKind)).toEqual(["month", "month", "month", "month"]);
    expect(["Q1", "q4", "YTD", "FY", "Region"].map(periodKind)).toEqual(["quarter", "quarter", "ytd", "fy", "other"]);
  });

  it("is off unless enabled", () => {
    expect(applyPeriodView(grid, { ...view({}), enabled: false })).toBe(grid);
  });

  it("Quarters & FY: Q1-Q4, YTD before FY at the end", () => {
    expect(periods(applyPeriodView(grid, view({ view: "quarters" })))).toEqual(["Q1", "Q2", "Q3", "Q4", "YTD", "FY"]);
  });

  it("YTD at the start", () => {
    expect(periods(applyPeriodView(grid, view({ view: "quarters", ytdPosition: "start" })))).toEqual(["YTD", "Q1", "Q2", "Q3", "Q4", "FY"]);
  });

  it("Monthly: Jan-Dec then YTD, no FY", () => {
    expect(periods(applyPeriodView(grid, view({ view: "months" })))).toEqual(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "YTD"]);
  });

  it("All periods: months with each quarter after them, YTD, FY", () => {
    expect(periods(applyPeriodView(grid, view({ view: "full" })))).toEqual(PERIODS);
  });

  it("FY only, with and without YTD", () => {
    expect(periods(applyPeriodView(grid, view({ view: "fy" })))).toEqual(["YTD", "FY"]);
    expect(periods(applyPeriodView(grid, view({ view: "fy", showYtd: false })))).toEqual(["FY"]);
  });

  it("Budget & Var ($) and Var (%) toggles drop their measures", () => {
    const noBudget = applyPeriodView(grid, view({ view: "fy", showYtd: false, showBudget: false }));
    expect(noBudget.map(c => c.measure.name)).toEqual(["Actual", "Variance %"]);
    const noPct = applyPeriodView(grid, view({ view: "fy", showYtd: false, showVariancePct: false }));
    expect(noPct.map(c => c.measure.name)).toEqual(["Actual", "Budget", "Variance"]);
  });
});

describe("negative numbers in brackets", () => {
  it("brackets negatives only when asked", () => {
    expect(withNegativeStyle("-1,234.50", -1234.5, "parentheses")).toBe("(1,234.50)");
    expect(withNegativeStyle("-1,234.50", -1234.5, "minus")).toBe("-1,234.50");
    expect(withNegativeStyle("12.0%", 0.12, "parentheses")).toBe("12.0%");
  });
});
