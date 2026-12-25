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
    <div className="rounded-card bg-well px-6 py-12 text-center">
      <h3 className="title text-[1.25rem] text-ink">{title}</h3>
      <p className="mx-auto mt-2 max-w-md text-ink-2">{description}</p>
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  );
}
