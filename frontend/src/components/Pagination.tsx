import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { PaginationMeta } from '../services/types';

export function Pagination({
  pagination,
  onPageChange,
}: {
  pagination: PaginationMeta;
  onPageChange: (page: number) => void;
}) {
  if (pagination.totalPages <= 1 && pagination.total <= pagination.limit) return null;

  return (
    <div className="flex items-center justify-between border-t border-rule px-5 py-3 text-[0.95rem] text-ink-3">
      <span>
        Page <span className="num text-ink">{pagination.page}</span> of{' '}
        <span className="num text-ink">{pagination.totalPages}</span>
        <span className="ml-2">({pagination.total} entries)</span>
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="btn btn-line btn-sm"
          disabled={pagination.page <= 1}
          onClick={() => onPageChange(pagination.page - 1)}
        >
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Previous
        </button>
        <button
          type="button"
          className="btn btn-line btn-sm"
          disabled={pagination.page >= pagination.totalPages}
          onClick={() => onPageChange(pagination.page + 1)}
        >
          Next
          <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
