import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { BrandLogo, BrandMark } from './BrandLogo';

const PROMISES = [
  'Answers in Hindi, English and Hinglish.',
  'Books, moves and reminds, and checks the clinic’s records afterwards.',
  'Medical decisions stay with the doctor, always.',
];

// Sign-in and sign-up share one frame: the form, and beside it a single plain statement of what
// the product does, with the loop behind it.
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
    <div className="grid min-h-screen bg-sheet lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col px-5 py-7 sm:px-10">
        <Link to="/" aria-label="CareLoop home" className="self-start">
          <BrandLogo />
        </Link>
        <div className="mx-auto flex w-full max-w-[27rem] flex-1 flex-col justify-center py-10">
          <p className="label">{eyebrow}</p>
          <h1 className="display mt-2 text-[2.6rem] text-ink">{title}</h1>
          <p className="mt-3 text-ink-2">{lede}</p>
          <div className="mt-8">{children}</div>
          <div className="mt-8 text-ink-2">{footer}</div>
        </div>
      </div>

      <aside className="hidden p-4 pl-0 lg:block">
        <div className="on-brand relative flex h-full flex-col justify-between overflow-hidden rounded-panel bg-brand p-12 text-white">
          <BrandMark
            className="pointer-events-none absolute -right-52 -top-40 h-[52rem] w-[52rem] text-white/[0.08]"
            dot="fill-patient"
          />
          <p className="label relative text-white/80">Voice-first care coordination</p>
          <div className="relative">
            <p className="display text-[3.6rem] xl:text-[4.2rem]">Care that picks up the phone.</p>
            <p className="display mt-5 text-[1.9rem] !leading-snug text-patient">बोलिए, क्लिनिक सुन रहा है।</p>
            <ul className="mt-10 space-y-3 text-[1.05rem] text-white/90">
              {PROMISES.map((line) => (
                <li key={line} className="flex gap-3">
                  <Check className="mt-0.5 h-5 w-5 shrink-0 text-patient" strokeWidth={3} aria-hidden="true" />
                  {line}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </aside>
    </div>
  );
}
