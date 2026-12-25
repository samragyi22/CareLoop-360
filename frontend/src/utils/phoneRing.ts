// What the server says happened when a phone was asked to ring, put into words.
export type PhoneRingState =
  | 'RINGING'
  | 'ALREADY_RINGING'
  | 'ON_A_CALL'
  | 'NOT_SET_UP'
  | 'NO_NUMBER'
  | 'NUMBER_NOT_ALLOWED'
  | 'CALLS_SWITCHED_OFF'
  | 'OUTSIDE_HOURS'
  | 'RESTING'
  | 'NOTHING_WAITING'
  | 'REFUSED';

export interface PhoneRing {
  state: PhoneRingState;
  twilioCode?: number;
}

export interface RingNote {
  tone: 'good' | 'wait' | 'alert';
  text: string;
}

const NUMBER_NOT_VERIFIED = 21219;

export function ringNoteForClinic(ring: PhoneRing, patientName: string): RingNote {
  const name = patientName.split(' ')[0];
  const onPage = 'The message has not been delivered.';
  switch (ring.state) {
    case 'RINGING':
      return { tone: 'good', text: `Ringing ${name}’s phone now. It can take a few seconds to connect.` };
    case 'ALREADY_RINGING':
      return { tone: 'wait', text: `${name}’s phone is already ringing. If that call does not read this message, press “Ring now” after it ends.` };
    case 'ON_A_CALL':
      return { tone: 'wait', text: `${name} is on a CareLoop call right now. Press “Ring now” once it ends.` };
    case 'NOT_SET_UP':
      return { tone: 'alert', text: `Phone calls are not set up on this server, so ${name}’s phone will not ring. ${onPage}` };
    case 'NO_NUMBER':
      return { tone: 'alert', text: `${name} has no phone number on their profile, so there is nothing to ring. ${onPage}` };
    case 'NUMBER_NOT_ALLOWED':
      return {
        tone: 'alert',
        text: `The number on ${name}’s profile is not on this server’s list of numbers it may ring (CALL_ALLOWED_NUMBERS), so their phone will not ring. ${onPage}`,
      };
    case 'CALLS_SWITCHED_OFF':
      return { tone: 'alert', text: `${name} has switched voice calls off, so their phone will not ring. ${onPage}` };
    case 'OUTSIDE_HOURS':
      return { tone: 'wait', text: `It is outside ${name}’s calling hours. CareLoop will ring when they next begin.` };
    case 'RESTING':
      return { tone: 'wait', text: `${name} was rung a few minutes ago. CareLoop will try again shortly.` };
    case 'NOTHING_WAITING':
      return { tone: 'wait', text: 'That message is no longer waiting, so there is nothing to ring about.' };
    case 'REFUSED':
      return {
        tone: 'alert',
        text:
          ring.twilioCode === NUMBER_NOT_VERIFIED
            ? `Twilio refused the call because ${name}’s number is not verified. A trial account can only ring numbers listed under Verified Caller IDs in the Twilio Console. ${onPage}`
            : `Twilio refused the call${ring.twilioCode ? ` (error ${ring.twilioCode})` : ''}, so ${name}’s phone did not ring. ${onPage}`,
      };
  }
}

export function ringNoteForPatient(ring: PhoneRing): RingNote {
  switch (ring.state) {
    case 'RINGING':
      return { tone: 'good', text: 'Ringing you now. It can take a few seconds to connect.' };
    case 'ALREADY_RINGING':
      return { tone: 'wait', text: 'Your phone should already be ringing.' };
    case 'ON_A_CALL':
      return { tone: 'wait', text: 'You are on a CareLoop call right now. Try again once it ends.' };
    case 'NO_NUMBER':
      return { tone: 'alert', text: 'Add your phone number first, with the country code.' };
    case 'NUMBER_NOT_ALLOWED':
      return { tone: 'alert', text: 'CareLoop is not allowed to ring this number yet. Ask your clinic to add it.' };
    case 'REFUSED':
      return {
        tone: 'alert',
        text:
          ring.twilioCode === NUMBER_NOT_VERIFIED
            ? 'The phone service has not verified this number yet, so the call was refused. Ask your clinic to verify it.'
            : 'The phone service refused the call. Check the number, then try again.',
      };
    case 'NOTHING_WAITING':
      return { tone: 'good', text: 'Number saved. Your clinic has nothing waiting for you right now; your phone will ring when it sends a message.' };
    default:
      return { tone: 'alert', text: 'CareLoop cannot ring phones right now. Please try again later.' };
  }
}
