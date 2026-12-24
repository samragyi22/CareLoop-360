import { Phone } from 'lucide-react';
import { Button } from '../components/ui';
import type { RingingCall } from '../services/care.service';

function describe(call: RingingCall): { title: string; detail: string } {
  const clinic = call.clinicId?.name ?? 'your clinic';
  const doctor = call.doctorId?.name;
  switch (call.kind) {
    case 'FOLLOW_UP':
      return {
        title: `CareLoop is calling for ${clinic}`,
        detail: `${doctor ?? 'Your doctor'} would like to know how you are doing. It is a few short questions.`,
      };
    case 'DOCTOR_REPLY':
      return {
        title: `${doctor ?? clinic} has answered your question`,
        detail: 'CareLoop will read the answer to you and check that it is clear.',
      };
    case 'APPOINTMENT_REMINDER':
      return {
        title: `A reminder from ${clinic}`,
        detail: 'About your appointment coming up, and how to prepare for it.',
      };
    default:
      return {
        title: `CareLoop is calling for ${clinic}`,
        detail: `${doctor ?? 'The clinic'} has a message for you. CareLoop will read it and check that it is clear.`,
      };
  }
}

export function IncomingCall({
  call,
  more,
  onAnswer,
  onDecline,
  disabled,
}: {
  call: RingingCall;
  more: number;
  onAnswer: () => void;
  onDecline: () => void;
  disabled?: boolean;
}) {
  const { title, detail } = describe(call);
  return (
    <section
      className="sheet animate-rise flex flex-col gap-5 border-leaf p-5 sm:flex-row sm:items-center sm:p-6"
      style={{ boxShadow: '3px 3px 0 0 var(--color-leaf)' }}
      aria-live="polite"
    >
      <div className="relative ml-3 mr-2 flex h-14 w-14 shrink-0 items-center justify-center">
        <span className="absolute inset-0 animate-ring rounded-full bg-leaf" />
        <span className="absolute inset-0 animate-ring rounded-full bg-leaf [animation-delay:0.9s]" />
        <span className="relative flex h-14 w-14 items-center justify-center rounded-full bg-leaf text-sheet">
          <Phone className="h-6 w-6" strokeWidth={2.2} />
        </span>
      </div>
      <div className="min-w-0 flex-1">
        <p className="label !text-leaf">Incoming call{more > 0 ? ` · ${more} more waiting` : ''}</p>
        <h2 className="title mt-1 text-[1.35rem] text-ink">{title}</h2>
        <p className="mt-1 text-ink-2">{detail}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Button variant="quiet" onClick={onDecline} disabled={disabled}>
          Not now
        </Button>
        <Button variant="primary" icon={<Phone className="h-4 w-4" />} onClick={onAnswer} disabled={disabled}>
          Answer
        </Button>
      </div>
    </section>
  );
}
