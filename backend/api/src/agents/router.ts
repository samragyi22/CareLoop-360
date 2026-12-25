// Decides who handles a turn without asking the model. A model request is the scarcest thing in a
// call, so anything that can be recognised from the words alone is recognised here.
import { detectClinicalQuestion } from './safety';
import { conditionSpecialty, namedSpecialty } from './specialties';
import { mentionsAnotherDay, pickOfferedSlot } from './timeParse';
import type { AgentType, ConversationState } from './types';

export type Route =
  | { kind: 'SMALLTALK'; type: 'GREETING' | 'THANKS' | 'HELP' | 'GOODBYE' }
  | { kind: 'DIRECT'; agent: AgentType; tool: string; args: Record<string, unknown> }
  // `guess` marks a turn that matched nothing and was simply left with whoever was helping.
  | { kind: 'AGENT'; agent: AgentType; guess?: boolean };

const wordCount = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

const GOODBYE =
  /\b(bye|good ?b?y+e?|that'?s all|that is all|that'?s it|nothing else|nothing more|no thanks?( you)?|bas itna hi|aur kuch nahi|alvida|phir milenge|rakhti hoon|rakhta hoon)\b|बाय|अलविदा|बस इतना ही|और कुछ नहीं|फिर मिलेंगे/i;
const GREETING =
  /^(hi|hello|hey|hii|helo|namaste|namaskar|good (morning|afternoon|evening))\b|^(नमस्ते|नमस्कार|हेलो|हैलो|हाय)/i;
const THANKS = /\b(thanks|thank you|thankyou|thank u|shukriya|dhanyavaad|dhanyawad)\b|धन्यवाद|शुक्रिया|थैंक/i;
const HELP =
  /\b(what can you do|what do you do|how can you help|what can i ask|who are you|kya kar sakt[ie]|aap kaun|kaise madad)\b|क्या कर सकत|आप कौन|कैसे मदद/i;

const HUMAN =
  /\b(speak|talk|connect|transfer)\b.*\b(human|person|staff|receptionist|someone|somebody|agent|operator)\b|\breal person\b|\bcall me back\b|\bcallback\b|\b(staff|receptionist|kisi|insaan) se baat\b|स्टाफ़? से बात|किसी से बात|इंसान से बात|रिसेप्शन/i;

const APPOINTMENT =
  /\b(book|booking|appointments?|appoint|slots?|schedule|reschedul\w*|postpone|prepone|cancel\w*|availab\w*|milna hai|milna chahta|milna chahti|dikhana hai|dikhaana hai|time chahiye|number lagana|badalna|shift kar)\b|अपॉइंटमेंट|अपाइंटमेंट|अपोइंटमेंट|बुक|स्लॉट|कैंसल|कैंसिल|रद्द|समय चाहिए|दिखाना है|मिलना है|रीशेड्यूल|बदलना/i;

const MY_APPOINTMENTS =
  /\b(my|mera|meri|mere)\b.*\b(appointments?)\b.*\b(kab|when|what|which|list|show|status|details|bata\w*)\b|\b(when|what time|kab)\b.*\b(my|mera|meri)\b.*\bappointment|\b(do i have|upcoming|next)\b.*\bappointments?\b|(मेरा|मेरी|मेरे).*अपॉइंटमेंट.*(कब|बता|कौन)/i;
const CANCEL = /\bcancel\w*\b|कैंसल|कैंसिल|रद्द/i;
const BOOK_OR_MOVE =
  /\b(book|reschedul\w*|postpone|prepone|move|shift|change|badal\w*)\b|बुक|बदल|रीशेड्यूल/i;
const MOVE = /\b(reschedul\w*|postpone|prepone|move|shift|change|badal\w*)\b|बदल|रीशेड्यूल/i;
// A clock time or a part of the day. The model reads those; the shortcuts below do not.
const TIME_OF_DAY =
  /\b(a\.?m\.?|p\.?m\.?|morning|afternoon|evening|night|subah|savere|dopahar|shaam|sham|raat|baje)\b|सुबह|सवेरे|दोपहर|शाम|रात|बजे/i;

const PREPARATION =
  /\b(prepar\w*|fasting|khali pet|taiyari|taiyaari|what (should|do) i (bring|need|carry)|kya lana|before (my|the) (appointment|test|visit|scan))\b|तैयारी|खाली पेट|क्या लाना/i;

const INFORMATION =
  /\b(address|location|where is|directions|phone number|contact|timings?|opening|open|close|closing|hours|which doctors?|doctors? (do you have|are there|available)|specialists?|services?|clinics?|hospitals?|kahan hai|kahaan hai|pata kya|kitne baje|kaun se doctor|kaunse doctor|fees?|charges?)\b|कहाँ है|कहां है|पता क्या|कितने बजे|कौन से डॉक्टर|कौनसे डॉक्टर|क्लिनिक|सेवाएं|सेवाएँ|फ़ीस|फीस/i;

const SYMPTOMS =
  /\b(pain|aches?|aching|fever|cough\w*|cold|vomit\w*|nausea|headache|dizz\w*|rash|swelling|swollen|bleeding|breathless|tired|weak\w*|symptoms?|not (feeling )?well|unwell|sick|feeling (bad|worse|better|sick|weak|low)|sugar level|blood pressure|bp|dard|bukhar|bukhaar|khansi|khaansi|ulti|chakkar|kamzori|kamjori|sujan|soojan|tabiyat|tabeeyat|takleef|taklif|pareshani)\b|दर्द|बुखार|खांसी|खाँसी|उल्टी|चक्कर|कमज़ोरी|कमजोरी|सूजन|तबीयत|तबियत|तकलीफ़|तकलीफ/i;

// Questions only a clinician may answer. They are passed on word for word, never answered.
const QUESTION_FOR_DOCTOR =
  /\b(should i|can i|may i|is it (safe|ok|okay|normal|fine)|do i need to)\b.*\b(take|stop|continue|eat|drink|exercise|skip|use|apply|medicine|tablets?|pills?|dose)\b|\b(medicines?|medications?|tablets?|pills?|dose|dosage|dawai|dawa|goli)\b|\b(ask|tell|message)\b.*\b(doctor|dr)\b|\bdoctor (ko|se) (bata|pooch|puch|keh)\w*|\bside effects?\b|दवाई|दवा |गोली|डॉक्टर (को|से) (बता|पूछ|कह)/i;

export function routeTurn(text: string, state: ConversationState): Route {
  const words = wordCount(text);

  if (GOODBYE.test(text) && words <= 8) return { kind: 'SMALLTALK', type: 'GOODBYE' };
  if (HELP.test(text) && words <= 10) return { kind: 'SMALLTALK', type: 'HELP' };

  if (HUMAN.test(text)) {
    return {
      kind: 'DIRECT',
      agent: 'HUMAN_ESCALATION',
      tool: 'request_staff_help',
      args: { reason: text.slice(0, 400) },
    };
  }

  // Choosing one of the times just offered needs no model at all.
  if (state.lastSlots.length > 0 && !mentionsAnotherDay(text)) {
    const slot = pickOfferedSlot(text, state.lastSlots, state.offeredTimes);
    if (slot) {
      return {
        kind: 'DIRECT',
        agent: 'APPOINTMENT',
        tool: 'pick_slot',
        args: { time: slot.displayTime, date: slot.date },
      };
    }
  }

  // "I have diabetes", "lungs mein problem hai": offer the doctor who looks after that straight
  // away, with no model request. A sentence that also names a day or a time goes to the model,
  // which reads those.
  const condition = conditionSpecialty(text);
  const plain = !/\d/.test(text) && !mentionsAnotherDay(text) && !TIME_OF_DAY.test(text);
  const seeDoctorFor = (specialty: string): Route => ({
    kind: 'DIRECT',
    agent: 'APPOINTMENT',
    tool: 'book_appointment',
    args: { specialty, reason: text.slice(0, 300) },
  });

  if (APPOINTMENT.test(text)) {
    if (MY_APPOINTMENTS.test(text) && !BOOK_OR_MOVE.test(text) && !CANCEL.test(text)) {
      return { kind: 'DIRECT', agent: 'APPOINTMENT', tool: 'my_appointments', args: {} };
    }
    if (condition && plain && !CANCEL.test(text) && !MOVE.test(text)) return seeDoctorFor(condition);
    return { kind: 'AGENT', agent: 'APPOINTMENT' };
  }

  if (PREPARATION.test(text)) return { kind: 'AGENT', agent: 'INFORMATION' };

  if (detectClinicalQuestion(text) || QUESTION_FOR_DOCTOR.test(text)) {
    // A symptom report that also asks something still needs the symptoms written down properly.
    if (SYMPTOMS.test(text)) return { kind: 'AGENT', agent: 'INTAKE' };
    return {
      kind: 'DIRECT',
      agent: 'INTAKE',
      tool: 'ask_clinic_question',
      args: { question: text.slice(0, 600) },
    };
  }

  if (condition && plain) return seeDoctorFor(condition);
  // Just asked "which doctor, or what is it for?": a short answer such as "skin" or "bachche ke
  // liye" names the kind of doctor.
  if (state.workflowStep === 'DISCOVERING' && plain && words <= 6) {
    const kind = namedSpecialty(text);
    if (kind) return seeDoctorFor(kind);
  }

  if (SYMPTOMS.test(text)) return { kind: 'AGENT', agent: 'INTAKE' };
  if (INFORMATION.test(text)) return { kind: 'AGENT', agent: 'INFORMATION' };

  if (GREETING.test(text) && words <= 5) return { kind: 'SMALLTALK', type: 'GREETING' };
  if (THANKS.test(text) && words <= 6) return { kind: 'SMALLTALK', type: 'THANKS' };

  // Mid-task replies ("Dr. Mehta", "tomorrow", "the general one") stay with whoever was helping.
  const sticky = state.activeAgent;
  if (sticky === 'APPOINTMENT' || sticky === 'INFORMATION' || sticky === 'INTAKE') {
    return { kind: 'AGENT', agent: sticky, guess: true };
  }
  return { kind: 'AGENT', agent: 'GENERAL', guess: true };
}
