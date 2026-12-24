import type { ReactNode } from 'react';

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-[3px] border border-dashed border-rule-2 px-6 py-10 text-center">
      <h3 className="title text-[1.1rem] text-ink">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-ink-3">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
