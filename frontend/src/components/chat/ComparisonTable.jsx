// Bảng so sánh 2-3 sản phẩm theo cùng tiêu chí trong khung trợ lý AI
'use client';

import Link from 'next/link';

// Hiển thị bảng so sánh cuộn ngang giữa các sản phẩm được chọn
export default function ComparisonTable({ comparison }) {
  if (!comparison || !Array.isArray(comparison.columns) || comparison.columns.length < 2) {
    return null;
  }

  return (
    <div className="mt-2.5 rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full text-[11px] border-collapse">
          <thead>
            <tr className="bg-neutral-50 dark:bg-neutral-800/80 border-b border-neutral-200 dark:border-neutral-700">
              <th className="text-left p-2 font-semibold text-neutral-600 dark:text-neutral-300 whitespace-nowrap">
                Tiêu chí
              </th>
              {comparison.columns.map((col) => (
                <th
                  key={col.productId}
                  className="text-left p-2 font-semibold text-neutral-900 dark:text-neutral-100 min-w-[115px]"
                >
                  <Link
                    href={`/products/${encodeURIComponent(col.slug || col.productId)}`}
                    className="hover:text-brand-blue hover:underline line-clamp-2"
                  >
                    {col.name}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {(comparison.rows || []).map((row) => (
              <tr key={row.criterion}>
                <td className="p-2 font-medium text-neutral-600 dark:text-neutral-400 align-top whitespace-nowrap">
                  <div>{row.criterion}</div>
                  {row.diffNote && (
                    <div className="text-[10px] text-brand-blue dark:text-blue-400 font-normal mt-0.5">
                      {row.diffNote}
                    </div>
                  )}
                </td>
                {(row.values || []).map((val, idx) => (
                  <td
                    key={`${row.criterion}-${idx}`}
                    className="p-2 text-neutral-800 dark:text-neutral-200 align-top"
                  >
                    {val || 'Chưa có thông tin'}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {comparison.note && (
        <div className="px-2.5 py-2 border-t border-neutral-100 dark:border-neutral-800 bg-blue-50/50 dark:bg-blue-950/20 text-[11px] text-neutral-700 dark:text-neutral-300">
          {comparison.note}
        </div>
      )}
    </div>
  );
}
