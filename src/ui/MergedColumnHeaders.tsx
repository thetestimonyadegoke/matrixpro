/**
 * Merged Column Headers Component
 * Renders multi-level column headers with Year above Months style merging
 */

import React, { memo, useMemo, useState } from "react";
import { FlattenedNode } from "../model/tree";
import { MeasureInfo } from "../model/pivot";
import { SortConfig, SortDirection } from "../model/sorting";
import { ColumnFormat, quickFormatHeaderLabel, resolveColumnFormat } from "../format/directFormats";
import { VisualSettings, defaultSettings } from "../settings/settings";

// The default header fill follows the theme's subtle surface; an edited color wins.
const headerBackground = (settings: { headers: { backgroundColor: string } }) =>
  settings.headers.backgroundColor === defaultSettings.headers.backgroundColor ? "var(--mx-surface-subtle)" : settings.headers.backgroundColor;

export type ColumnArrangement = "time-then-measure" | "measure-then-time";

export interface MergedColumnHeadersProps {
  columns: FlattenedNode[];
  measures: MeasureInfo[];
  arrangement: ColumnArrangement;
  sortConfig: SortConfig;
  onSort: (columnKey: string, measureIndex: number) => void;
  onContextMenu: (e: React.MouseEvent, columnKey?: string, measureIndex?: number) => void;
  /** Drag-to-reorder: measures reorder globally; period/group headers move as a block among siblings. */
  onColumnReorder?: (move: ColumnMove) => void;
  allowInteractions: boolean;
  rowHeaderWidth: number;
  columnWidth: number;
  scrollLeft: number;
  totalContentWidth: number;
  selectedColumnKeys?: Set<string>;
  onColumnHeaderClick?: (
    columnKey: string,
    measureIndex: number,
    modifiers: { ctrl: boolean; shift: boolean },
    selectionKeys?: string[]
  ) => void;
  onStartResize: (clientX: number) => void;
  onStartRowHeaderResize: (clientX: number) => void;
  /** Per-column direct formats, keyed by "<colKey>::m<measureIndex>". */
  colFormats?: Record<string, ColumnFormat>;
  colWidths: Record<string, number>;
  gridColumns?: { key: string; col: FlattenedNode; measure: MeasureInfo; measureIndex: number }[];
  settings: VisualSettings;
  labelOverrides?: Record<string, string>;
  /** Hierarchy field names for columns (e.g. ["Year", "Month"]). Used for corner labels. */
  columnLevelNames?: string[];
}

export type ColumnMove =
  | { kind: "measure"; from: number; to: number; side: "before" | "after" }
  | { kind: "group"; fromKeys: string[]; toKeys: string[]; side: "before" | "after" };

type DragSpec =
  | { id: string; kind: "measure"; measureIndex: number }
  | { id: string; kind: "group"; keys: string[]; row: number; parent: string };

interface HeaderCell {
  key: string;
  label: string;
  colSpan: number;
  level: number;
  isLeaf: boolean;
  columnKey?: string;
  measureIndex?: number;
  selectionKeys?: string[];
  sortDirection?: SortDirection;
  isSubtotal?: boolean;
  isGrandTotal?: boolean;
}

interface HeaderRow {
  level: number;
  cells: HeaderCell[];
}

export const MergedColumnHeaders: React.FC<MergedColumnHeadersProps> = memo(({
  columns,
  measures,
  arrangement,
  sortConfig,
  onSort,
  onContextMenu,
  allowInteractions,
  rowHeaderWidth,
  columnWidth,
  scrollLeft,
  totalContentWidth,
  selectedColumnKeys,
  onColumnHeaderClick,
  onStartResize,
  onStartRowHeaderResize,
  colFormats,
  colWidths,
  gridColumns = [],
  settings,
  labelOverrides,
  columnLevelNames = [],
  onColumnReorder,
}) => {
  // Column drag-to-reorder. A measure header moves that measure everywhere; a period or group
  // header moves its whole block among its siblings. The drop lands before or after the hovered
  // header depending on which half of it the pointer is over.
  const [drag, setDrag] = useState<DragSpec | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; side: "before" | "after" } | null>(null);
  const canReorder = allowInteractions && !!onColumnReorder;

  const headerRows = useMemo(() => {
    return buildMergedHeaders(columns, measures, arrangement, sortConfig, gridColumns);
  }, [columns, measures, arrangement, sortConfig, gridColumns]);

  const handleHeaderClick = (
    e: React.MouseEvent,
    cell: HeaderCell
  ) => {
    if (!allowInteractions || !cell.selectionKeys?.length) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const shift = e.shiftKey;
    const fallbackColumnKey = cell.columnKey ?? cell.selectionKeys[0].split("::m")[0];
    const fallbackMeasureIndex = cell.measureIndex ?? Number(cell.selectionKeys[0].split("::m")[1] ?? 0);
    onColumnHeaderClick?.(fallbackColumnKey, fallbackMeasureIndex, { ctrl, shift }, cell.selectionKeys);
    // Preserve existing sort behavior only on plain clicks (no modifier),
    // so Ctrl/Shift clicks are reserved for multi-select without side effects.
    if (cell.isLeaf && cell.columnKey !== undefined && cell.measureIndex !== undefined && !ctrl && !shift) {
      onSort(cell.columnKey, cell.measureIndex);
    }
  };

  return (
    <div
      className={`merged-column-headers ${settings.headers.showGridlines === false ? "hdr-grid-off" : ""} ${settings.headers.gridlineColor ? "hdr-grid-colored" : ""}`}
      style={settings.headers.gridlineColor ? ({ "--mx-hdr-grid": settings.headers.gridlineColor } as React.CSSProperties) : undefined}
    >
      {headerRows.map((row, rowIndex) => (
        <div
          key={`header-row-${rowIndex}`}
          className={`merged-header-row level-${row.level}`}
          style={{ flexShrink: 0 }}
        >
          {/* Fixed row header corner for all header rows */}
          <div
            className="merged-header-cell corner"
            style={{
              width: rowHeaderWidth,
              minWidth: rowHeaderWidth,
              backgroundColor: (() => {
                const isMeasureRow = arrangement === "measure-then-time" ? rowIndex === 0 : rowIndex === headerRows.length - 1;
                if (isMeasureRow) {
                  return settings.headers.colHeaderLeafBg || headerBackground(settings);
                }
                const levelIndex = arrangement === "measure-then-time" ? rowIndex - 1 : rowIndex;
                if (levelIndex === 0 && settings.headers.colHeaderLevel0Bg) {
                  return settings.headers.colHeaderLevel0Bg;
                }
                if (levelIndex === 1 && settings.headers.colHeaderLevel1Bg) {
                  return settings.headers.colHeaderLevel1Bg;
                }
                return headerBackground(settings);
              })(),
            }}
          >
            {(() => {
              const isMeasureRow = arrangement === "measure-then-time" ? rowIndex === 0 : rowIndex === headerRows.length - 1;
              if (isMeasureRow) return "";
              const levelIndex = arrangement === "measure-then-time" ? rowIndex - 1 : rowIndex;
              const levelName = columnLevelNames[levelIndex];
              return levelName || "";
            })()}
            <div 
              className="row-header-width-resize-handle" 
              style={{
                position: "absolute",
                right: 0,
                top: 0,
                bottom: 0,
                width: 5,
                cursor: "col-resize",
                zIndex: 10
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onStartRowHeaderResize(e.clientX);
              }}
            />
          </div>

          {/* Scrollable header track synced with body scroll */}
          <div
            className="merged-header-row-track"
            style={{
              width: totalContentWidth,
              transform: `translateX(-${scrollLeft}px)`,
            }}
          >
            {row.cells.map((cell, cellIndex) => {
              const compositeKey = cell.isLeaf && cell.columnKey !== undefined && cell.measureIndex !== undefined
                ? `${cell.columnKey}::m${cell.measureIndex}`
                : undefined;
              const selectionKeys = cell.selectionKeys ?? (compositeKey ? [compositeKey] : []);
              const isColSelected = selectionKeys.length > 0 && selectionKeys.some(key => selectedColumnKeys?.has(key));
              const firstSelectionParts = selectionKeys[0]?.split("::m") ?? [];
              const firstSelectionMeasure = firstSelectionParts.length > 1 ? Number(firstSelectionParts[1]) : undefined;
              const colFmt = cell.columnKey !== undefined && cell.measureIndex !== undefined
                ? resolveColumnFormat(colFormats || {}, cell.columnKey, cell.measureIndex)
                : selectionKeys[0]?.startsWith("m:")
                  ? colFormats?.[selectionKeys[0]]
                : firstSelectionParts[0] && firstSelectionMeasure !== undefined
                  ? resolveColumnFormat(colFormats || {}, firstSelectionParts[0], firstSelectionMeasure)
                  : undefined;
              const totalStyle = getTotalHeaderStyle(settings, cell.isSubtotal, cell.isGrandTotal);
              // Only show quick format suffix ("in Thousands" etc.) on leaf-level
              // measure headers — NOT on hierarchy level headers (Year, Month)
              const suffix = cell.isLeaf ? quickFormatHeaderLabel(colFmt?.quickFormat) : "";
              const baseLabel = (labelOverrides && (cell.columnKey ? labelOverrides[cell.columnKey] : (cell.measureIndex !== undefined ? labelOverrides[`m_${cell.measureIndex}`] : undefined))) || cell.label;
              const displayLabel = suffix ? `${baseLabel} ${suffix}` : baseLabel;

              // Resolve background color:
              // 1. Direct column format override
              let resolvedBg = colFmt?.backgroundColor;

              // 2. Level-specific overrides
              if (!resolvedBg) {
                if (row.level === 0 && settings.headers.colHeaderLevel0Bg) {
                  resolvedBg = settings.headers.colHeaderLevel0Bg;
                } else if (row.level === 1 && settings.headers.colHeaderLevel1Bg) {
                  resolvedBg = settings.headers.colHeaderLevel1Bg;
                } else if (cell.isLeaf && settings.headers.colHeaderLeafBg) {
                  resolvedBg = settings.headers.colHeaderLeafBg;
                }
              }

              // 3. Total/Subtotal backgrounds, falling back to header background if totals are defaults
              if (!resolvedBg) {
                if (cell.isGrandTotal) {
                  resolvedBg = settings.totals.grandTotalBackgroundColor !== "#d1d5db"
                    ? settings.totals.grandTotalBackgroundColor
                    : headerBackground(settings);
                } else if (cell.isSubtotal) {
                  resolvedBg = settings.totals.subtotalBackgroundColor !== "#f3f4f6"
                    ? settings.totals.subtotalBackgroundColor
                    : headerBackground(settings);
                } else {
                  // 4. General header background color fallback
                  resolvedBg = headerBackground(settings);
                }
              }

              const hasCustomBg = colFmt?.backgroundColor || 
                                  settings.headers.colHeaderLevel0Bg || 
                                  settings.headers.colHeaderLevel1Bg || 
                                  settings.headers.colHeaderLeafBg ||
                                  settings.headers.backgroundColor !== "#f5f5f5";

              const presetBackground =
                !cell.isSubtotal && !cell.isGrandTotal && !hasCustomBg
                  ? settings.layout.stylePreset === "ledger"
                    ? row.level === 0 ? "#f8fafc" : undefined
                    : settings.layout.stylePreset === "editorial"
                      ? row.level === 0 ? "#fcfaf7" : row.level === 1 ? "#fffaf0" : undefined
                      : undefined
                  : undefined;

              const headerBreakStyle = row.level === 0 && cellIndex > 0 && settings.layout.columnBreak !== "none"
                ? settings.layout.columnBreak === "section"
                  ? "3px double var(--mx-border, #cbd5e1)"
                  : "2px solid var(--mx-border, #cbd5e1)"
                : undefined;

              // Calculate width based on underlying columns
              let currentIdx = 0;
              for (let i = 0; i < cellIndex; i++) {
                currentIdx += row.cells[i].colSpan;
              }

              let width = 0;
              for (let i = 0; i < cell.colSpan; i++) {
                const gc = gridColumns[currentIdx + i];
                if (gc) {
                  width += colWidths[gc.col.key] || columnWidth;
                } else {
                  width += columnWidth;
                }
              }

              // What dragging this header means: a measure, or a block of columns under one parent.
              const firstSelection = selectionKeys[0];
              const measureFromKey = firstSelection?.startsWith("m:") ? Number(firstSelection.slice(2)) : undefined;
              let spec: DragSpec | null = null;
              if (canReorder) {
                if (measureFromKey !== undefined && Number.isFinite(measureFromKey)) {
                  spec = { id: cell.key, kind: "measure", measureIndex: measureFromKey };
                } else if (selectionKeys.length > 0 && !firstSelection.startsWith("m:")) {
                  const firstColumn = gridColumns.find(gc => gc.key === firstSelection);
                  spec = {
                    id: cell.key,
                    kind: "group",
                    keys: selectionKeys,
                    row: rowIndex,
                    parent: JSON.stringify((firstColumn?.col.path || []).slice(0, cell.level)),
                  };
                }
              }
              const canDropHere = !!(drag && spec && drag.id !== spec.id && drag.kind === spec.kind
                && (spec.kind === "measure" || (drag.kind === "group" && drag.row === spec.row && drag.parent === spec.parent)));
              const dropSide = dropTarget?.id === cell.key && canDropHere ? dropTarget.side : null;

              return (
              <div
                key={`${cell.key}-${cellIndex}`}
                className={`merged-header-cell ${cell.isLeaf ? "leaf" : "group"} ${cell.sortDirection && cell.sortDirection !== "none" ? "sorted" : ""} ${isColSelected ? "col-selected" : ""} ${spec ? "is-draggable" : ""} ${drag && drag.id === cell.key ? "is-dragging" : ""} ${dropSide ? `drop-${dropSide}` : ""}`}
                draggable={!!spec}
                onDragStart={spec ? (e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", cell.label);
                  setDrag(spec);
                } : undefined}
                onDragOver={spec && drag ? (e) => {
                  if (!canDropHere) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  const rect = e.currentTarget.getBoundingClientRect();
                  const side = e.clientX < rect.left + rect.width / 2 ? "before" : "after";
                  if (dropTarget?.id !== cell.key || dropTarget.side !== side) setDropTarget({ id: cell.key, side });
                } : undefined}
                onDrop={spec && drag ? (e) => {
                  e.preventDefault();
                  const side = dropTarget?.id === cell.key ? dropTarget.side : "before";
                  if (canDropHere) {
                    if (drag.kind === "measure" && spec!.kind === "measure") {
                      onColumnReorder!({ kind: "measure", from: drag.measureIndex, to: spec!.measureIndex, side });
                    } else if (drag.kind === "group" && spec!.kind === "group") {
                      onColumnReorder!({ kind: "group", fromKeys: drag.keys, toKeys: spec!.keys, side });
                    }
                  }
                  setDrag(null);
                  setDropTarget(null);
                } : undefined}
                onDragEnd={spec ? () => { setDrag(null); setDropTarget(null); } : undefined}
                style={{
                  width: width,
                  minWidth: width,
                  ...totalStyle,
                  ...(presetBackground ? { backgroundColor: presetBackground } : {}),
                  ...(resolvedBg ? { backgroundColor: resolvedBg } : {}),
                  ...(headerBreakStyle ? { borderLeft: headerBreakStyle } : {}),
                }}
                onClick={(e) => handleHeaderClick(e, cell)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  onContextMenu(e, cell.columnKey, cell.measureIndex);
                }}
                role={selectionKeys.length > 0 ? "button" : undefined}
                tabIndex={selectionKeys.length > 0 && allowInteractions ? 0 : undefined}
              >
                <span 
                  className="merged-header-label"
                  style={{
                    // Measure titles (the leaf row) keep their own colour at every level, including under
                    // total columns when the leaf row has its own fill, so they stay readable on it.
                    color: colFmt?.textColor
                      || (cell.isLeaf && settings.headers.colHeaderLeafBg ? "var(--mx-col-leaf-color)" : totalStyle.color)
                      || (cell.isLeaf ? "var(--mx-col-leaf-color)" : (cell.level === 0 ? "var(--mx-col-l0-color)" : (cell.level === 1 ? "var(--mx-col-l1-color)" : "inherit"))),
                    fontWeight: colFmt?.bold ? 800 : undefined,
                    fontStyle: colFmt?.italic ? "italic" : undefined,
                    textDecoration: colFmt?.underline ? "underline" : undefined,
                    whiteSpace: "normal",
                    wordBreak: "break-word",
                    textAlign: "center",
                    display: "block",
                    width: "100%",
                  }}
                >
                  {displayLabel}
                </span>
                {cell.isLeaf && cell.sortDirection && cell.sortDirection !== "none" && (
                  <span className="merged-header-sort-icon">
                    {cell.sortDirection === "asc" ? "↑" : "↓"}
                  </span>
                )}
                {cell.isLeaf && allowInteractions && cell.columnKey !== undefined && (
                  <button
                    type="button"
                    className="merged-header-menu"
                    title="Column options"
                    aria-label={`Options for ${baseLabel}`}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      onContextMenu(e, cell.columnKey, cell.measureIndex);
                    }}
                  >
                    ⋯
                  </button>
                )}
                {cell.isLeaf && (
                  <div 
                    className="col-resize-handle" 
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onStartResize(e.clientX);
                    }}
                  />
                )}
              </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
});

MergedColumnHeaders.displayName = "MergedColumnHeaders";

function getTotalHeaderStyle(
  settings: VisualSettings,
  isSubtotal?: boolean,
  isGrandTotal?: boolean
): React.CSSProperties {
  if (isGrandTotal) {
    return {
      backgroundColor: settings.totals.grandTotalBackgroundColor,
      color: settings.totals.grandTotalTextColor,
      fontWeight: settings.totals.grandTotalBold ? 700 : undefined,
    };
  }

  if (isSubtotal) {
    return {
      backgroundColor: settings.totals.subtotalBackgroundColor,
      color: settings.totals.subtotalTextColor,
      fontWeight: settings.totals.subtotalBold ? 700 : undefined,
    };
  }

  return {};
}

export function buildMergedHeaders(
  columns: FlattenedNode[],
  measures: MeasureInfo[],
  arrangement: ColumnArrangement,
  sortConfig: SortConfig,
  gridColumns?: { key: string; col: FlattenedNode; measure: MeasureInfo; measureIndex: number }[]
): HeaderRow[] {
  if (gridColumns && gridColumns.length > 0) {
    return buildHeadersFromGridColumns(gridColumns, arrangement, sortConfig);
  }

  if (columns.length === 0) {
    return buildMeasureOnlyHeaders(measures, sortConfig);
  }

  // Determine max depth of column hierarchy
  const maxLevel = Math.max(...columns.map(c => c.level), 0);

  if (arrangement === "time-then-measure") {
    return buildTimeFirstHeaders(columns, measures, maxLevel, sortConfig);
  } else {
    return buildMeasureFirstHeaders(columns, measures, maxLevel, sortConfig);
  }
}

function buildHeadersFromGridColumns(
  gridColumns: { key: string; col: FlattenedNode; measure: MeasureInfo; measureIndex: number }[],
  arrangement: ColumnArrangement,
  sortConfig: SortConfig
): HeaderRow[] {
  const maxDepth = Math.max(...gridColumns.map(gc => Math.max(1, gc.col.path?.length || 1)), 1);

  if (arrangement === "measure-then-time") {
    const rows: HeaderRow[] = [];
    const measureCells: HeaderCell[] = [];
    for (let i = 0; i < gridColumns.length; i++) {
      const gc = gridColumns[i];
      measureCells.push({
        key: `measure-top-${gc.key}-${i}`,
        label: gc.measure.name,
        colSpan: 1,
        level: 0,
        isLeaf: false,
        selectionKeys: [`m:${gc.measureIndex}`],
        isSubtotal: gc.col.isSubtotal,
        isGrandTotal: gc.col.isGrandTotal,
      });
    }
    rows.push({ level: 0, cells: measureCells });

    for (let level = 0; level < maxDepth; level++) {
      rows.push({
        level: level + 1,
        cells: buildContiguousHeaderCells(gridColumns, level, sortConfig, level === maxDepth - 1),
      });
    }
    return rows.filter(row => row.cells.length > 0);
  }

  const rows: HeaderRow[] = [];
  for (let level = 0; level < maxDepth; level++) {
    const cells = buildContiguousHeaderCells(gridColumns, level, sortConfig, false);
    if (cells.length > 0) rows.push({ level, cells });
  }

  rows.push({
    level: maxDepth,
    cells: gridColumns.map((gc, index) => ({
      key: `measure-${gc.key}-${index}`,
      label: gc.measure.name,
      colSpan: 1,
      level: maxDepth,
      isLeaf: true,
      columnKey: gc.col.key,
      measureIndex: gc.measureIndex,
      selectionKeys: [`m:${gc.measureIndex}`],
      isSubtotal: gc.col.isSubtotal,
      isGrandTotal: gc.col.isGrandTotal,
      sortDirection: sortConfig.columnKey === gc.col.key && sortConfig.measureIndex === gc.measureIndex
        ? sortConfig.direction
        : "none",
    })),
  });

  return rows;
}

function buildContiguousHeaderCells(
  gridColumns: { key: string; col: FlattenedNode; measure: MeasureInfo; measureIndex: number }[],
  level: number,
  sortConfig: SortConfig,
  asLeaf: boolean
): HeaderCell[] {
  const cells: HeaderCell[] = [];
  let index = 0;

  while (index < gridColumns.length) {
    const current = gridColumns[index];
    const pathLength = current.col.path ? current.col.path.length : 1;
    const groupPath = (current.col.path || []).slice(0, level + 1).map(value => String(value ?? ""));
    const groupKey = groupPath.join("\u0001") || current.col.key;
    // Total columns carry no value of their own, so their path is empty or just the parent's.
    // Name them on the first header row they own; the rows beneath stay blank.
    const totalLabel = current.col.isGrandTotal || (current.col.isSubtotal && pathLength === 0)
      ? (level === 0 ? "Grand Total" : "")
      : current.col.isSubtotal && level === pathLength
        ? "Total"
        : "";
    const groupLabel = level < pathLength
      ? (groupPath[groupPath.length - 1] || current.col.label || "")
      : totalLabel;
    let span = 1;

    while (index + span < gridColumns.length) {
      const next = gridColumns[index + span];
      const nextPath = (next.col.path || []).slice(0, level + 1).map(value => String(value ?? ""));
      const nextKey = nextPath.join("\u0001") || next.col.key;
      if (nextKey !== groupKey) break;
      span++;
    }

    cells.push({
      key: `grid-${level}-${current.col.key}-${index}`,
      label: groupLabel,
      colSpan: span,
      level,
      isLeaf: asLeaf && span === 1,
      columnKey: asLeaf && span === 1 ? current.col.key : undefined,
      measureIndex: asLeaf && span === 1 ? current.measureIndex : undefined,
      selectionKeys: gridColumns.slice(index, index + span).map(gc => gc.key),
      isSubtotal: current.col.isSubtotal,
      isGrandTotal: current.col.isGrandTotal,
      sortDirection: asLeaf && span === 1 && sortConfig.columnKey === current.col.key && sortConfig.measureIndex === current.measureIndex
        ? sortConfig.direction
        : "none",
    });
    index += span;
  }

  return cells;
}

function buildMeasureOnlyHeaders(
  measures: MeasureInfo[],
  sortConfig: SortConfig
): HeaderRow[] {
  const cells: HeaderCell[] = measures.map((m, i) => ({
    key: `measure-${i}`,
    label: m.name,
    colSpan: 1,
    level: 0,
    isLeaf: true,
    columnKey: `col:measure_${i}`,
    measureIndex: i,
    selectionKeys: [`m:${i}`],
    sortDirection: sortConfig.columnKey === `col:measure_${i}` && sortConfig.measureIndex === i
      ? sortConfig.direction
      : "none",
  }));

  return [{ level: 0, cells }];
}

function buildTimeFirstHeaders(
  columns: FlattenedNode[],
  measures: MeasureInfo[],
  maxLevel: number,
  sortConfig: SortConfig
): HeaderRow[] {
  const rows: HeaderRow[] = [];

  // Build hierarchy levels (Year, Quarter, Month, etc.)
  for (let level = 0; level <= maxLevel; level++) {
    const cells: HeaderCell[] = [];
    for (let i = 0; i < columns.length; i++) {
      const col = columns[i];
      if (col.level === level) {
        // This column is at current level - count how many visual leaf descendants
        const leafCount = countLeafDescendants(i, columns);
        const totalSpan = leafCount * measures.length;

        cells.push({
          key: `col-${col.key}-${level}`,
          label: col.label,
          colSpan: totalSpan,
          level,
          isLeaf: false,
          selectionKeys: collectLegacySelectionKeys(i, columns, measures),
          isSubtotal: col.isSubtotal,
          isGrandTotal: col.isGrandTotal,
        });
      } else if (col.level < level && isVisualLeaf(col, i, columns)) {
        // Render placeholder cell for visual leaf from a higher level to maintain layout alignment
        cells.push({
          key: `col-placeholder-${col.key}-${level}`,
          label: "", // Empty placeholder
          colSpan: measures.length,
          level,
          isLeaf: false,
          selectionKeys: [],
          isSubtotal: col.isSubtotal,
          isGrandTotal: col.isGrandTotal,
        });
      }
    }

    if (cells.length > 0) {
      rows.push({ level, cells });
    }
  }

  // Add measure row at the bottom
  const measureCells: HeaderCell[] = [];
  for (let i = 0; i < columns.length; i++) {
    const col = columns[i];
    const nextCol = columns[i + 1];

    // Bottom measure cells only appear under visual leaves
    if (col.isLeaf || col.isSubtotal || !nextCol || nextCol.level <= col.level) {
      for (let m = 0; m < measures.length; m++) {
        measureCells.push({
          key: `measure-${col.key}-${m}`,
          label: measures[m].name,
          colSpan: 1,
          level: maxLevel + 1,
          isLeaf: true,
          columnKey: col.key,
          measureIndex: m,
          selectionKeys: [`m:${m}`],
          isSubtotal: col.isSubtotal,
          isGrandTotal: col.isGrandTotal,
          sortDirection: sortConfig.columnKey === col.key && sortConfig.measureIndex === m
            ? sortConfig.direction
            : "none",
        });
      }
    }
  }

  if (measureCells.length > 0) {
    rows.push({ level: maxLevel + 1, cells: measureCells });
  }

  return rows;
}

function buildMeasureFirstHeaders(
  columns: FlattenedNode[],
  measures: MeasureInfo[],
  maxLevel: number,
  sortConfig: SortConfig
): HeaderRow[] {
  const rows: HeaderRow[] = [];
    const leafColumns = columns.filter((c, i) => isVisualLeaf(c, i, columns));


  // Measure row at top
  const measureCells: HeaderCell[] = measures.map((m, i) => ({
    key: `measure-top-${i}`,
    label: m.name,
    colSpan: leafColumns.length,
    level: 0,
    isLeaf: false,
    selectionKeys: [`m:${i}`],
  }));

  rows.push({ level: 0, cells: measureCells });

  // Time hierarchy rows below
  for (let level = 0; level <= maxLevel; level++) {
    const cells: HeaderCell[] = [];

    for (let m = 0; m < measures.length; m++) {
      for (let i = 0; i < columns.length; i++) {
        const col = columns[i];
        if (col.level === level) {
          const leafCount = countLeafDescendants(i, columns);
          cells.push({
            key: `col-${col.key}-${level}-m${m}`,
            label: col.label,
            colSpan: leafCount,
            level: level + 1,
            isLeaf: level === maxLevel,
            columnKey: level === maxLevel ? col.key : undefined,
            measureIndex: level === maxLevel ? m : undefined,
            selectionKeys: level === maxLevel ? [`m:${m}`] : collectLegacySelectionKeys(i, columns, [measures[m]], m),
            isSubtotal: col.isSubtotal,
            isGrandTotal: col.isGrandTotal,
            sortDirection: level === maxLevel && sortConfig.columnKey === col.key && sortConfig.measureIndex === m
              ? sortConfig.direction
              : "none",
          });
        } else if (col.level < level && isVisualLeaf(col, i, columns)) {
          // Render placeholder cell for visual leaf from a higher level to maintain layout alignment
          cells.push({
            key: `col-placeholder-${col.key}-${level}-m${m}`,
            label: "", // Empty placeholder
            colSpan: 1,
            level: level + 1,
            isLeaf: level === maxLevel,
            columnKey: level === maxLevel ? col.key : undefined,
            measureIndex: level === maxLevel ? m : undefined,
            selectionKeys: [],
            isSubtotal: col.isSubtotal,
            isGrandTotal: col.isGrandTotal,
          });
        }
      }
    }

    if (cells.length > 0) {
      rows.push({ level: level + 1, cells });
    }
  }

  return rows;
}

function countLeafDescendants(nodeIndex: number, allColumns: FlattenedNode[]): number {
  const node = allColumns[nodeIndex];

  // If it's already a visual leaf, count is 1
  const next = allColumns[nodeIndex + 1];
  if (node.isLeaf || node.isSubtotal || !next || next.level <= node.level) {
    return 1;
  }

  let count = 0;
  for (let i = nodeIndex + 1; i < allColumns.length; i++) {
    const col = allColumns[i];
    const nextCol = allColumns[i + 1];

    // Stop if we exit the parent branch
    if (col.level <= node.level) break;

    // Count if this node is a visual leaf OR a subtotal
    if (col.isLeaf || col.isSubtotal || !nextCol || nextCol.level <= col.level) {
      count++;
    }
  }

  return count || 1;
}

function isVisualLeaf(node: FlattenedNode, nodeIndex: number, allColumns: FlattenedNode[]): boolean {
  const next = allColumns[nodeIndex + 1];
  return node.isLeaf || node.isSubtotal || !next || next.level <= node.level;
}

function collectLegacySelectionKeys(
  nodeIndex: number,
  allColumns: FlattenedNode[],
  measures: MeasureInfo[],
  measureOffset = 0
): string[] {
  const node = allColumns[nodeIndex];
  const keys: string[] = [];
  const addMeasureKeys = (col: FlattenedNode) => {
    measures.forEach((_, idx) => keys.push(`${col.key}::m${measureOffset + idx}`));
  };

  if (isVisualLeaf(node, nodeIndex, allColumns)) {
    addMeasureKeys(node);
    return keys;
  }

  for (let i = nodeIndex + 1; i < allColumns.length; i++) {
    const col = allColumns[i];
    if (col.level <= node.level) break;
    if (isVisualLeaf(col, i, allColumns)) addMeasureKeys(col);
  }

  return keys;
}
