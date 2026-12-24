import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo } from './BrandLogo';

// Sign-in and sign-up share one frame: the form on paper, and beside it a single plain statement
// of what the product does.
export function AuthFrame({
  eyebrow,
  title,
  lede,
  children,
  footer,
}: {
  eyebrow: string;
  title: string;
  lede: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
      <div className="flex flex-col px-5 py-7 sm:px-10">
        <Link to="/" aria-label="CareLoop home" className="self-start">
          <BrandLogo />
        </Link>
        <div className="mx-auto flex w-full max-w-[26rem] flex-1 flex-col justify-center py-10">
          <p className="label">{eyebrow}</p>
          <h1 className="title mt-2 text-[2.1rem] text-ink">{title}</h1>
          <p className="mt-2 text-ink-2">{lede}</p>
          <div className="mt-7">{children}</div>
          <div className="mt-7 border-t border-rule pt-5 text-[0.95rem] text-ink-2">{footer}</div>
        </div>
      </div>

      <aside className="relative hidden overflow-hidden bg-spine text-paper lg:flex lg:flex-col lg:justify-between lg:p-12">
        <p className="label !text-paper/55">Voice-first care coordination</p>
        <div>
          <p className="display text-[3.1rem] leading-[1.04]">
            Care that picks up the phone.
          </p>
          <p className="mt-4 font-display text-[1.5rem] text-paper/80">बोलिए, क्लिनिक सुन रहा है।</p>
        </div>
        <ul className="space-y-2 border-t border-paper/20 pt-5 text-paper/75">
          <li>Answers in Hindi, English and Hinglish.</li>
          <li>Books, moves and reminds — and checks the clinic’s records afterwards.</li>
          <li>Medical decisions stay with the doctor, always.</li>
        </ul>
      </aside>
    </div>
  );
}
