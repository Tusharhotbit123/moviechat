import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react';
import { Button } from '@/components/atoms';
import { EmptyState, SearchField } from '@/components/molecules';

export interface Column<Row> {
  key: string;
  header: string;
  cell: (row: Row) => ReactNode;
  sortValue?: (row: Row) => string | number;
  hideBelow?: 'tablet' | 'desktop';
  sticky?: boolean;
}

export function DataTable<Row>({
  rows,
  columns,
  rowKey,
  searchable,
  searchText,
  emptyText = 'No matching records.',
  pageSize = 20,
  selectable = false,
}: {
  rows: Row[];
  columns: Column<Row>[];
  rowKey: (row: Row) => string;
  searchable?: (row: Row) => string;
  searchText?: string;
  emptyText?: string;
  pageSize?: number;
  selectable?: boolean;
}) {
  const [query, setQuery] = useState(searchText ?? '');
  const [sort, setSort] = useState<{ key: string; direction: 'asc' | 'desc' }>();
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const matches = normalized && searchable
      ? rows.filter((row) => searchable(row).toLowerCase().includes(normalized))
      : rows;
    if (!sort) return matches;
    const column = columns.find(({ key }) => key === sort.key);
    if (!column?.sortValue) return matches;

    return [...matches].sort((left, right) => {
      const a = column.sortValue?.(left) ?? '';
      const b = column.sortValue?.(right) ?? '';
      const result = typeof a === 'number' && typeof b === 'number'
        ? a - b
        : String(a).localeCompare(String(b));

      return sort.direction === 'asc' ? result : -result;
    });
  }, [columns, query, rows, searchText, searchable, sort]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pages);
  const visible = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const toggleSort = (column: Column<Row>) => {
    if (!column.sortValue) return;
    setSort((current) => current?.key === column.key
      ? { key: column.key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { key: column.key, direction: 'asc' });
  };

  return (
    <div className="data-table">
      {searchable && (
        <div className="data-table__toolbar">
          <SearchField value={query} onChange={(value) => { setQuery(value); setPage(1); }} />
          <span>{filtered.length.toLocaleString()} records</span>
        </div>
      )}
      {visible.length ? (
        <div className="data-table__viewport" tabIndex={0}>
          <table>
            <thead><tr>
              {selectable && <th className="selection-cell"><span className="sr-only">Select</span></th>}
              {columns.map((column) => (
                <th
                  key={column.key}
                  className={`${column.sticky ? 'is-sticky' : ''} ${column.hideBelow ? `hide-${column.hideBelow}` : ''}`}
                >
                  <button disabled={!column.sortValue} onClick={() => toggleSort(column)}>
                    {column.header}
                    {sort?.key === column.key
                      ? sort.direction === 'asc' ? <ArrowUp /> : <ArrowDown />
                      : column.sortValue && <ChevronsUpDown />}
                  </button>
                </th>
              ))}
            </tr></thead>
            <tbody>
              {visible.map((row) => {
                const key = rowKey(row);

                return (
                  <tr key={key} data-selected={selected.has(key)}>
                    {selectable && <td className="selection-cell"><input type="checkbox" checked={selected.has(key)} aria-label={`Select row ${key}`} onChange={() => setSelected((current) => {
                      const next = new Set(current);
                      if (next.has(key)) next.delete(key);
                      else next.add(key);

                      return next;
                    })} /></td>}
                    {columns.map((column) => <td key={column.key} className={`${column.sticky ? 'is-sticky' : ''} ${column.hideBelow ? `hide-${column.hideBelow}` : ''}`}>{column.cell(row)}</td>)}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <EmptyState description={emptyText} />}
      {pages > 1 && (
        <footer className="data-table__pagination">
          <span>Page {safePage} of {pages}</span>
          <div><Button size="sm" disabled={safePage === 1} onClick={() => setPage((value) => value - 1)}>Previous</Button><Button size="sm" disabled={safePage === pages} onClick={() => setPage((value) => value + 1)}>Next</Button></div>
        </footer>
      )}
    </div>
  );
}
