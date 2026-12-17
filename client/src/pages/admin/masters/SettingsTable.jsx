import { useState } from 'react';
import { DataTable } from '../../../components/common/DataTable';
import './SettingsTable.css';

export function SettingsTable({ data, searchValues, placeholder, ...props }) {
    const [query, setQuery] = useState('');
    const terms = query.trim().toLowerCase().split(/\s+/);
    const rows = query.trim() && searchValues ? data.filter(row => {
        const text = searchValues(row).join(' ').toLowerCase();
        return terms.every(term => text.includes(term));
    }) : data;
    const { columns, onSort, sortBy, sortDir } = props;

    return (
        <div className="space-y-3">
            {searchValues && (
                <div className="flex flex-wrap items-center gap-3">
                    <input type="search" placeholder={placeholder} aria-label={placeholder}
                        className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 focus:ring-2 focus:ring-blue-500 sm:max-w-sm"
                        value={query} onChange={event => setQuery(event.target.value)} />
                    <span role="status" className="text-sm text-gray-600">แสดง {rows.length} จาก {data.length} รายการ</span>
                    {query && <button type="button" className="min-h-11 text-sm text-blue-700 underline" onClick={() => setQuery('')}>ล้างคำค้น</button>}
                </div>
            )}
            {onSort && (
                <div className="flex items-center gap-2 lg:hidden">
                    <select aria-label="เรียงตาม" className="min-h-11 min-w-0 flex-1 rounded-lg border bg-white px-2"
                        value={sortBy} onChange={event => onSort(event.target.value)}>
                        {columns.map(col => {
                            const key = col.sortKey ?? col.accessor;
                            return key && col.sortable !== false && <option key={key} value={key}>เรียงตาม {col.header}</option>;
                        })}
                    </select>
                    <button type="button" className="min-h-11 rounded-lg border bg-white px-3 text-sm"
                        onClick={() => onSort(sortBy)}>{sortDir === 'asc' ? 'น้อยไปมาก ↑' : 'มากไปน้อย ↓'}</button>
                </div>
            )}
            <DataTable {...props} data={rows} dense containerClassName="settings-table" />
        </div>
    );
}
