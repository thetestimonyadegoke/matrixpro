/**
 * Calculated Rows System
 * Manages visual-level computed rows for financial statements
 * (e.g., Gross Profit = Revenue - COGS, EBITDA, Net Profit)
 */

import { FlattenedNode } from "../model/tree";
import { CellValue, MeasureInfo } from "../model/pivot";
import { generateCellKey } from "../model/keys";
import { FormulaEngine } from "./FormulaEngine";
import { formatValue } from "../model/pivot";
import { ColumnFormat, resolveColumnFormat } from "../format/directFormats";
import { VisualSettings } from "../settings/settings";

export type RowFormulaType = "sum" | "subtract" | "custom";

export interface RowStyle {
  bold: boolean;
  italic: boolean;
  backgroundColor: string;
  textColor: string;
  borderTop: "none" | "single" | "double";
  borderBottom: "none" | "single" | "double";
  indentOverride: number | null;
}

export interface CalculatedRowDefinition {
  id: string;
  name: string;
  formulaType: RowFormulaType;
  rowReferences: string[];
  customFormula: string;
  placement?: "before" | "after" | "child";
  targetRowKey?: string;
  parentRowKey: string | null;
  insertAfterRowKey: string | null;
  insertAtTop: boolean;
  style: RowStyle;
  includeInTotals: boolean;
  isSubtotal: boolean;
  enabled: boolean;
  order: number;
  /**
   * When true (or unset — legacy default), this row's formula is evaluated
   * against the merged cellMap (base cells + calculated column measures).
   * When false, it uses the pre-calc-measure base cellMap — column calc
   * measures are not visible to this row.
   */
  evaluateColumnsBeforeRows?: boolean;
  // ──────────────────────────────────────────────────────────────────────────
  // Inserted-row discriminator. Legacy rows have `undefined` which is treated
  // as `"calculated"`. New kinds ("blank" / "group" / "child" / "divider")
  // skip formula evaluation (see applyCalculatedRows) but still produce a
  // virtual FlattenedNode so the Row renderer can draw the appropriate chrome.
  // ──────────────────────────────────────────────────────────────────────────
  kind?: "calculated" | "blank" | "group" | "child" | "divider";
  /** Group only — persisted collapsed state. */
  collapsed?: boolean;
  /** Blank only — row height in px. */
  height?: number;
  /** Divider only — line style + colour. */
  lineStyle?: "single" | "double" | "dashed";
  lineColor?: string;
  /** Child / group hierarchy — references the parent group's `id`. */
  parentGroupId?: string;
  /** Row-level numeric display override. Wins over column formatting in the renderer. */
  numberFormat?: string;
  /** Optional decimals for row-level numeric display. */
  decimals?: number;
  /** Row-level quick formatting for inserted/calculated row forms. */
  quickFormat?: "none" | "number" | "currency" | "percentage";
  scalingFactor?: "none" | "thousands" | "millions" | "billions" | "trillions" | "auto";
  /** When true, this row's scaling/format completely replaces column-level formatting. */
  overrideColumnFormat?: boolean;
}

export interface CalculatedRowsConfig {
  rows: CalculatedRowDefinition[];
}

export const defaultRowStyle: RowStyle = {
  bold: true,
  italic: false,
  backgroundColor: "",
  textColor: "",
  borderTop: "none",
  borderBottom: "single",
  indentOverride: null,
};

export const defaultCalculatedRowsConfig: CalculatedRowsConfig = {
  rows: [],
};

/**
 * Generate a unique ID for a new calculated row
 */
export function generateCalcRowId(): string {
  const randomBytes = new Uint8Array(4);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(randomBytes);
  } else {
    for (let i = 0; i < 4; i++) {
      randomBytes[i] = (Date.now() + i * 17) % 256;
    }
  }
  const hex = Array.from(randomBytes).map(b => b.toString(16).padStart(2, "0")).join("");
  return `calcrow_${Date.now()}_${hex}`;
}

/**
 * Create a default calculated row definition
 */
export function createDefaultCalcRow(order: number): CalculatedRowDefinition {
  return {
    id: generateCalcRowId(),
    name: `Calculated Row ${order + 1}`,
    formulaType: "sum",
    rowReferences: [],
    customFormula: "",
    parentRowKey: null,
    insertAfterRowKey: null,
    insertAtTop: false,
    style: { ...defaultRowStyle },
    includeInTotals: true,
    isSubtotal: false,
    enabled: true,
    order,
  };
}

/**
 * Create a virtual FlattenedNode for a calculated (or blank/group/child/divider) row.
 *
 * The returned node is ALWAYS marked `isCalculatedRow: true` so downstream
 * code paths that gate calc-row behaviour still work; the `calcRowKind`
 * discriminator lets Row.tsx branch on the specific rendering variant.
 */
function createVirtualRowNode(
  def: CalculatedRowDefinition,
  indent: number,
  visibleIndex: number
): FlattenedNode {
  const kind = def.kind ?? "calculated";
  const safeStyle = def.style ?? defaultRowStyle;
  const childIndent = (safeStyle.indentOverride ?? indent) + (kind === "child" ? 1 : 0);
  return {
    key: `__calcrow__${def.id}`,
    label: kind === "blank" ? "" : def.name,
    value: kind === "blank" ? "" : def.name,
    level: 1,
    path: [def.name],
    children: [],
    isExpanded: false,
    isLeaf: true,
    isSubtotal: def.isSubtotal,
    isGrandTotal: false,
    indent: childIndent,
    hasChildren: false,
    visibleIndex,
    isCalculatedRow: true,
    calcRowKind: kind,
    calcRowDefId: def.id,
    groupCollapsed: kind === "group" ? def.collapsed === true : undefined,
    calcRowGroupId: def.parentGroupId,
    dividerProps: kind === "divider" ? {
      lineStyle: def.lineStyle ?? "single",
      lineColor: def.lineColor ?? "#d1d5db",
    } : undefined,
    blankHeight: kind === "blank" ? def.height : undefined,
    calculatedRowStyle: {
      bold: safeStyle.bold,
      italic: safeStyle.italic,
      backgroundColor: safeStyle.backgroundColor,
      textColor: safeStyle.textColor,
      borderTop: safeStyle.borderTop,
      borderBottom: safeStyle.borderBottom,
    },
  };
}

/**
 * Compute values for a calculated row across all columns and measures
 */
function computeCalculatedRowValues(
  def: CalculatedRowDefinition,
  referencedRows: FlattenedNode[],
  cellMap: Map<string, CellValue>,
  rows: FlattenedNode[],
  columns: FlattenedNode[],
  measures: MeasureInfo[],
  rowHierarchyLevels: string[] = [],
  allModelRows?: FlattenedNode[],
  settings?: VisualSettings,
  colFormats?: Record<string, ColumnFormat>
): Map<string, CellValue> {
  const result = new Map<string, CellValue>();
  const virtualRowKey = `__calcrow__${def.id}`;
  const engine = new FormulaEngine({
    currentRowKey: virtualRowKey,
    currentColKey: "",
    currentMeasureIndex: 0,
    rows: allModelRows || rows,
    columns,
    measures,
    cellMap,
    rowHierarchyLevels,
    calculatedMeasures: new Map<string, string>(),
    calculatedRows: new Map<string, string>(),
  });

  for (const col of columns) {
    for (const measure of measures) {
      let value: number | null = null;

      if (def.formulaType === "sum") {
        value = 0;
        for (const row of referencedRows) {
          const cellKey = generateCellKey(row.key, col.key, measure.index);
          const cell = cellMap.get(cellKey);
          if (cell?.value !== null && cell?.value !== undefined) {
            value += cell.value;
          }
        }
      } else if (def.formulaType === "subtract") {
        if (referencedRows.length >= 1) {
          const firstCellKey = generateCellKey(referencedRows[0].key, col.key, measure.index);
          const firstCell = cellMap.get(firstCellKey);
          
          let hasAnyValue = (firstCell?.value !== null && firstCell?.value !== undefined);
          value = firstCell?.value ?? 0;

          for (let i = 1; i < referencedRows.length; i++) {
            const cellKey = generateCellKey(referencedRows[i].key, col.key, measure.index);
            const cell = cellMap.get(cellKey);
            if (cell?.value !== null && cell?.value !== undefined) {
              value -= cell.value;
              hasAnyValue = true;
            }
          }
          if (!hasAnyValue) value = null;
        }
      } else if (def.formulaType === "custom") {
        const formula = def.customFormula.trim();
        if (formula) {
          engine.updateContext({
            currentRowKey: virtualRowKey,
            currentColKey: col.key,
            currentMeasureIndex: measure.index,
            rows: allModelRows || rows,
            cellMap,
          });
          const evaluation = engine.evaluate(formula.startsWith("=") ? formula.slice(1) : formula);
          value = evaluation.value;
        }
      }

      const cellKey = generateCellKey(virtualRowKey, col.key, measure.index);
      const colFmt = colFormats ? resolveColumnFormat(colFormats, col.key, measure.index) : undefined;
      
      result.set(cellKey, {
        value,
        formattedValue: formatValue(
          value, 
          def.numberFormat || colFmt?.numberFormat || measure.format || "", 
          settings,
          def.numberFormat ? { ...colFmt, numberFormat: def.numberFormat, decimals: def.decimals } : colFmt
        ),
        measureIndex: measure.index,
        rowKey: virtualRowKey,
        colKey: col.key,
      });
    }
  }

  return result;
}

/**
 * Insert calculated rows into the flattened row list and compute their values
 */
export function applyCalculatedRows(
  flattenedRows: FlattenedNode[],
  cellMap: Map<string, CellValue>,
  columns: FlattenedNode[],
  measures: MeasureInfo[],
  calcRowDefs: CalculatedRowDefinition[],
  /**
   * Optional pre-calc-measure cell map. When provided, rows with
   * `evaluateColumnsBeforeRows === false` compute against this map
   * instead of the merged one. When omitted, all rows use the merged map
   * (preserving historical behavior for callers that haven't been updated).
   */
  baseCellMap?: Map<string, CellValue>,
  /**
   * Complete catalog of all rows (ignoring expansion/filter state)
   * used for resolving row references in formulas.
   */
  allModelRows?: FlattenedNode[],
  settings?: VisualSettings,
  colFormats?: Record<string, ColumnFormat>
): {
  rows: FlattenedNode[];
  cellMap: Map<string, CellValue>;
} {
  if (calcRowDefs.length === 0) {
    return { rows: flattenedRows, cellMap };
  }

  // Filter enabled and sort by order
  const enabledDefs = calcRowDefs
    .filter(d => d.enabled)
    .sort((a, b) => a.order - b.order);

  if (enabledDefs.length === 0) {
    return { rows: flattenedRows, cellMap };
  }

  // Build row key map for reference lookup
  const rowKeyMap = new Map<string, FlattenedNode>();
  const catalogForLookup = allModelRows || flattenedRows;

  for (const row of catalogForLookup) {
    rowKeyMap.set(row.key, row);
    rowKeyMap.set(row.label.toLowerCase(), row);
    
    // Also index paths for faster lookup if possible
    const pathStr = row.path.join(" - ").toLowerCase();
    if (pathStr !== row.label.toLowerCase()) {
      rowKeyMap.set(pathStr, row);
    }
  }

  // Merge cell map
  const mergedCellMap = new Map(cellMap);
  const resultRows: FlattenedNode[] = [...flattenedRows];

  // Track ids of groups whose children should be skipped during flattening.
  const collapsedGroupIds = new Set<string>();
  const calcRowKeyById = new Map<string, string>();
  const calcRowIdByKey = new Map<string, string>();

  const findLastDescendantIndex = (targetKey: string): number => {
    const startIndex = resultRows.findIndex(r => r.key === targetKey);
    if (startIndex < 0) return -1;

    const targetRow = resultRows[startIndex];
    let endIndex = startIndex;
    for (let i = startIndex + 1; i < resultRows.length; i++) {
      if (resultRows[i].indent <= targetRow.indent) {
        break;
      }
      endIndex = i;
    }

    return endIndex;
  };

  // Which group each row adds into. A row placed "inside" a group may only
  // name it as its target, so resolve that before anything is evaluated.
  const groupIds = new Set(enabledDefs.filter(d => d.kind === "group").map(d => d.id));
  const parentGroupByDefId = new Map<string, string>();
  for (const def of enabledDefs) {
    const isChild = def.kind === "child" || def.placement === "child";
    const target = isChild ? (def.targetRowKey ?? def.parentRowKey ?? "").replace(/^__calcrow__/, "") : "";
    const parentId = def.parentGroupId || target;
    if (parentId !== def.id && groupIds.has(parentId)) {
      parentGroupByDefId.set(def.id, parentId);
    }
  }
  const groupNodes = new Map<string, FlattenedNode>();

  const rollUpGroup = (groupId: string | undefined, seen = new Set<string>()): void => {
    if (!groupId || seen.has(groupId)) return;
    seen.add(groupId);
    const groupKey = `__calcrow__${groupId}`;
    const childKeys = enabledDefs
      .filter(d => parentGroupByDefId.get(d.id) === groupId)
      .map(d => `__calcrow__${d.id}`);

    for (const col of columns) {
      for (const measure of measures) {
        let total: number | null = null;
        for (const childKey of childKeys) {
          const value = mergedCellMap.get(generateCellKey(childKey, col.key, measure.index))?.value;
          if (value !== null && value !== undefined) {
            total = (total ?? 0) + value;
          }
        }
        const colFmt = colFormats ? resolveColumnFormat(colFormats, col.key, measure.index) : undefined;
        mergedCellMap.set(generateCellKey(groupKey, col.key, measure.index), {
          value: total,
          formattedValue: formatValue(total, colFmt?.numberFormat || measure.format || "", settings, colFmt),
          measureIndex: measure.index,
          rowKey: groupKey,
          colKey: col.key,
        });
        const node = groupNodes.get(groupId);
        if (node && total !== null) node.hasGroupTotal = true;
      }
    }

    rollUpGroup(parentGroupByDefId.get(groupId), seen);
  };

  for (const def of enabledDefs) {
    const kind = def.kind ?? "calculated";

    // Child rows whose parent group is collapsed are emitted but their
    // FlattenedNode is NOT added to the visible output. We still create the
    // node (so collapse toggling doesn't require re-flattening from scratch)
    // but we skip the splice.
    const parentCollapsed = kind === "child" && def.parentGroupId
      ? collapsedGroupIds.has(def.parentGroupId)
      : false;

    // -------------------------------------------------------------------
    // Formula evaluation
    // "calculated" and "child" → full formula evaluation.
    // "group" → the sum of its child rows, refreshed as each child is
    //            evaluated, so rows further down can reference the total.
    // "blank" / "divider" → no numeric cells.
    // -------------------------------------------------------------------
    if (kind === "calculated" || kind === "child") {
      // Resolve referenced rows
      const referencedRows: FlattenedNode[] = [];
      for (const ref of def.rowReferences) {
        const row = rowKeyMap.get(ref) || rowKeyMap.get(ref.toLowerCase());
        if (row) {
          referencedRows.push(row);
        }
      }

      // Pick the cell-map layer this row should evaluate against.
      // - Undefined or true (the historical default): merged cellMap —
      //   calculated column measures are visible.
      // - false (explicit opt-out): base cellMap when provided, so column
      //   calc measures are NOT visible to this row's formula.
      const evalCellMap =
        def.evaluateColumnsBeforeRows === false && baseCellMap
          ? baseCellMap
          : mergedCellMap;

      // Compute values
      const calcValues = computeCalculatedRowValues(
        def,
        referencedRows,
        evalCellMap,
        resultRows,
        columns,
        measures,
        [],
        allModelRows,
        settings,
        colFormats
      );

      // Merge computed values
      for (const [key, value] of calcValues) {
        mergedCellMap.set(key, value);
      }
    }

    // The group was inserted before this row had values, so add it up now.
    if (kind === "calculated" || kind === "child") {
      rollUpGroup(parentGroupByDefId.get(def.id));
    }

    // Track collapsed groups so their children get hidden on this pass.
    if (kind === "group" && def.collapsed === true) {
      collapsedGroupIds.add(def.id);
    }

    // Skip visibility for children of collapsed groups.
    if (parentCollapsed) {
      // Still register in rowKeyMap for formula references / chaining.
      const ghost = createVirtualRowNode(def, 0, -1);
      rowKeyMap.set(ghost.key, ghost);
      rowKeyMap.set(def.name.toLowerCase(), ghost);
      calcRowKeyById.set(def.id, ghost.key);
      calcRowIdByKey.set(ghost.key, def.id);
      continue;
    }

    // Determine insertion position
    let insertIndex = resultRows.length;
    let indent = 0;

    const placement = def.placement ?? (def.parentRowKey ? "child" : def.insertAfterRowKey ? "after" : def.insertAtTop ? "before" : "after");
    const targetRowKey =
      def.targetRowKey ??
      def.parentRowKey ??
      def.insertAfterRowKey ??
      null;

    if (placement === "before" && !targetRowKey) {
      insertIndex = 0;
    } else if (targetRowKey) {
      const normalizedTargetKey = calcRowKeyById.get(targetRowKey) ?? targetRowKey;
      let targetRow = resultRows.find(r => r.key === normalizedTargetKey) || rowKeyMap.get(normalizedTargetKey);
      
      // If not found by key, try matching by label as a fallback
      if (!targetRow && typeof targetRowKey === "string") {
        const targetLower = targetRowKey.toLowerCase();
        targetRow = resultRows.find(r => 
          r.key.toLowerCase() === targetLower || 
          r.label.toLowerCase() === targetLower
        );
      }

      if (targetRow) {
        if (placement === "before") {
          const idx = resultRows.findIndex(r => r.key === targetRow.key || r.label.toLowerCase() === targetRow.label.toLowerCase());
          if (idx >= 0) {
            insertIndex = idx;
            indent = targetRow.indent;
          }
        } else if (placement === "child") {
          let lastDescendantIndex = findLastDescendantIndex(targetRow.key);
          if (lastDescendantIndex < 0) {
            const visibleTarget = resultRows.find(r => r.label.toLowerCase() === targetRow.label.toLowerCase());
            lastDescendantIndex = visibleTarget ? findLastDescendantIndex(visibleTarget.key) : -1;
            if (visibleTarget) targetRow = visibleTarget;
          }
          if (lastDescendantIndex >= 0) {
            insertIndex = lastDescendantIndex + 1;
            indent = targetRow.indent + 1;
          }

          if (!def.parentGroupId) {
            const targetGroupId = calcRowIdByKey.get(targetRow.key);
            if (targetGroupId) {
              def.parentGroupId = targetGroupId;
            }
          }
        } else {
          let idx = findLastDescendantIndex(targetRow.key);
          if (idx < 0) {
            const visibleTarget = resultRows.find(r => r.label.toLowerCase() === targetRow.label.toLowerCase());
            idx = visibleTarget ? findLastDescendantIndex(visibleTarget.key) : -1;
            if (visibleTarget) targetRow = visibleTarget;
          }
          if (idx >= 0) {
            insertIndex = idx + 1;
            indent = targetRow.indent;
          }
        }
      }
    } else if (def.insertAtTop) {
      insertIndex = 0;
    }

    // Create virtual node
    const virtualNode = createVirtualRowNode(def, indent, insertIndex);

    // A row inside a group sits one level under it, wherever it was inserted.
    let depth = 0;
    const seenGroups = new Set<string>();
    for (let id = parentGroupByDefId.get(def.id); id && !seenGroups.has(id); id = parentGroupByDefId.get(id)) {
      seenGroups.add(id);
      depth++;
    }
    if (depth > 0) {
      virtualNode.indent = def.style?.indentOverride ?? depth;
    }

    // Insert into result
    resultRows.splice(insertIndex, 0, virtualNode);
    if (kind === "group") {
      groupNodes.set(def.id, virtualNode);
      rollUpGroup(def.id); // children ordered ahead of the group already have values
    }

    // Update visible indices
    for (let i = insertIndex; i < resultRows.length; i++) {
      resultRows[i].visibleIndex = i;
    }

    // Add to lookup for chaining
    rowKeyMap.set(virtualNode.key, virtualNode);
    rowKeyMap.set(def.name.toLowerCase(), virtualNode);
    calcRowKeyById.set(def.id, virtualNode.key);
    calcRowIdByKey.set(virtualNode.key, def.id);
  }

  return { rows: resultRows, cellMap: mergedCellMap };
}

/**
 * Financial statement templates
 */
export interface FinancialTemplate {
  id: string;
  name: string;
  description: string;
  rows: Omit<CalculatedRowDefinition, "id" | "order">[];
}

export const financialTemplates: FinancialTemplate[] = [
  {
    id: "pnl-basic",
    name: "P&L Statement (Basic)",
    description: "Basic Profit & Loss structure with Gross Profit and Net Profit",
    rows: [
      {
        name: "Gross Profit",
        formulaType: "subtract",
        rowReferences: ["Revenue", "COGS"],
        customFormula: "",
        parentRowKey: null,
        insertAfterRowKey: "COGS",
        insertAtTop: false,
        style: { ...defaultRowStyle, bold: true, borderBottom: "single" },
        includeInTotals: true,
        isSubtotal: true,
        enabled: true,
      },
      {
        name: "Operating Income",
        formulaType: "subtract",
        rowReferences: ["Gross Profit", "Operating Expenses"],
        customFormula: "",
        parentRowKey: null,
        insertAfterRowKey: "Operating Expenses",
        insertAtTop: false,
        style: { ...defaultRowStyle, bold: true, borderBottom: "single" },
        includeInTotals: true,
        isSubtotal: true,
        enabled: true,
      },
      {
        name: "Net Profit",
        formulaType: "subtract",
        rowReferences: ["Operating Income", "Tax"],
        customFormula: "",
        parentRowKey: null,
        insertAfterRowKey: "Tax",
        insertAtTop: false,
        style: { ...defaultRowStyle, bold: true, borderBottom: "double" },
        includeInTotals: true,
        isSubtotal: true,
        enabled: true,
      },
    ],
  },
  {
    id: "pnl-ebitda",
    name: "P&L with EBITDA",
    description: "P&L structure including EBITDA calculation",
    rows: [
      {
        name: "Gross Profit",
        formulaType: "subtract",
        rowReferences: ["Revenue", "COGS"],
        customFormula: "",
        parentRowKey: null,
        insertAfterRowKey: "COGS",
        insertAtTop: false,
        style: { ...defaultRowStyle, bold: true, borderBottom: "single" },
        includeInTotals: true,
        isSubtotal: true,
        enabled: true,
      },
      {
        name: "EBITDA",
        formulaType: "subtract",
        rowReferences: ["Gross Profit", "Operating Expenses"],
        customFormula: "",
        parentRowKey: null,
        insertAfterRowKey: "Operating Expenses",
        insertAtTop: false,
        style: { ...defaultRowStyle, bold: true, borderBottom: "single" },
        includeInTotals: true,
        isSubtotal: true,
        enabled: true,
      },
      {
        name: "EBIT",
        formulaType: "subtract",
        rowReferences: ["EBITDA", "Depreciation", "Amortization"],
        customFormula: "",
        parentRowKey: null,
        insertAfterRowKey: "Amortization",
        insertAtTop: false,
        style: { ...defaultRowStyle, bold: true, borderBottom: "single" },
        includeInTotals: true,
        isSubtotal: true,
        enabled: true,
      },
    ],
  },
];

export function applyFinancialTemplate(
  template: FinancialTemplate
): CalculatedRowDefinition[] {
  return template.rows.map((row, index) => ({
    ...row,
    id: generateCalcRowId(),
    order: index,
  }));
}
