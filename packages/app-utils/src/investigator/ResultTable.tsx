// Shared by the investigator and metrics entry points. Keep this module
// free of CSS imports so esm.sh cannot emit a shared CSS-as-JS chunk.
import { Table } from '@capra/core';
import { useMemo } from 'react';
import {
  DEFAULT_MAX_COLS,
  DEFAULT_MAX_ROWS,
  formatCell,
  inferColumns,
} from './resultRows.js';

type Field = `field${number}`;
type Item = { id: number } & Record<Field, string>;

export interface ResultTableProps {
  /** Rows to render. Sparse and heterogeneous is expected. */
  rows: Record<string, unknown>[];
  /** Total rows the tool produced, when that exceeds what was handed in.
   *  Defaults to `rows.length`. */
  rowCount?: number;
  maxRows?: number;
  maxCols?: number;
  hiddenRowsNote?: string;
}

export function ResultTable({
  rows,
  rowCount,
  maxRows = DEFAULT_MAX_ROWS,
  maxCols = DEFAULT_MAX_COLS,
  hiddenRowsNote = '',
}: ResultTableProps) {
  // Search results may have duplicate IDs, nested values and arbitrary
  // field names. Give Capra independent row and column identifiers.
  const { columns, items } = useMemo(() => {
    const shown = rows.slice(0, maxRows);
    const columns = inferColumns(shown, maxCols).map((label, index) => ({
      id: `field${index}` as const, label,
    }));
    const items = shown.map((row, id) => {
      const item: Item = { id };
      for (const col of columns) item[col.id] = formatCell(row[col.label]);
      return item;
    });
    return { columns, items };
  }, [rows, maxRows, maxCols]);

  const hidden = Math.max(rowCount ?? rows.length, rows.length) - items.length;
  return (
    <>
      {columns.length > 0 && (
        <Table
          aria-label="Query results"
          density="tight"
          appearance="flat"
          items={items}
          columns={columns}
          visibleColumns={columns.map(col => col.id)}
        />
      )}
      {hidden > 0 && (
        <small>… {hidden} more row{hidden === 1 ? '' : 's'}{hiddenRowsNote}</small>
      )}
    </>
  );
}
