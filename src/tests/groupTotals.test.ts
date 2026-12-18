import { applyCalculatedRows } from "../calculations/calculatedRows";
import { generateCellKey } from "../model/keys";

const style = { bold: false, italic: false, backgroundColor: "", textColor: "", borderTop: "none", borderBottom: "none" };
const def = (id: string, order: number, extra: Record<string, unknown>) => ({
  id, name: id, enabled: true, order, formulaType: "custom", rowReferences: [], customFormula: "",
  isSubtotal: false, insertAfterRowKey: null, style, ...extra,
}) as never;

const run = (defs: never[]) => applyCalculatedRows(
  [], new Map(), [{ key: "c" } as never], [{ index: 0, name: "Actual", format: "" } as never], defs,
);
const valueOf = (result: ReturnType<typeof run>, id: string) =>
  result.cellMap.get(generateCellKey(`__calcrow__${id}`, "c", 0))?.value;

describe("group row totals", () => {
  const rows = [
    def("gp", 0, { kind: "group" }),
    def("a", 1, { kind: "child", placement: "child", parentRowKey: "gp", targetRowKey: "gp", customFormula: "2 + 3" }),
    def("b", 2, { kind: "child", placement: "child", parentRowKey: "gp", targetRowKey: "gp", customFormula: "10" }),
    def("double", 3, { customFormula: "[gp] * 2" }),
  ];

  it("adds up children that come after the group", () => {
    const result = run(rows);
    expect(valueOf(result, "gp")).toBe(15);
    expect(result.rows.find(r => r.key === "__calcrow__gp")?.hasGroupTotal).toBe(true);
  });

  it("lets a later row reference the total", () => {
    expect(valueOf(run(rows), "double")).toBe(30);
  });

  it("leaves a group with no children as a heading", () => {
    const result = run([def("gp", 0, { kind: "group" })]);
    expect(result.rows[0].hasGroupTotal).toBeUndefined();
  });
});
