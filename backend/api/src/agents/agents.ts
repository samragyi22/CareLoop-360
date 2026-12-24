import type { AgentType } from './types';

export type LlmAgentType = Extract<
  AgentType,
  'APPOINTMENT' | 'INFORMATION' | 'INTAKE' | 'HUMAN_ESCALATION' | 'GENERAL'
>;

export interface SpecializedAgentConfig {
  type: LlmAgentType;
  label: string;
  instructions: string;
  allowedTools: string[];
}

const APPOINTMENT_TOOLS = [
  'book_appointment',
  'pick_slot',
  'move_my_appointment',
  'cancel_my_appointment',
  'my_appointments',
];
const INFORMATION_TOOLS = [
  'find_doctors',
  'find_clinics',
  'clinic_info',
  'clinic_services',
  'preparation_info',
];
const INTAKE_TOOLS = ['record_health_update', 'ask_clinic_question'];

// Instructions stay short on purpose: they are sent with every request, and the key this runs on
// allows only a few thousand tokens a minute.
export const AGENTS: Record<LlmAgentType, SpecializedAgentConfig> = {
  APPOINTMENT: {
    type: 'APPOINTMENT',
    label: 'Appointment agent',
    instructions: [
      'You are the Appointment agent.',
      'New visit: book_appointment with whatever they said (doctor, specialty, day, time). With no day it finds the next opening. When they answer a follow-up ("Dr. Mehta", "tomorrow", "morning"), call it again with that detail added.',
      'They choose an offered time: pick_slot. Existing visit: move_my_appointment or cancel_my_appointment. To hear their bookings: my_appointments.',
      'Dates: use the YYYY-MM-DD from the calendar above, or a weekday name. Times: 24-hour HH:MM, so 5 in the evening is 17:00. If the time was not clearly said, leave it out and use partOfDay instead; never guess a time.',
    ].join('\n'),
    allowedTools: [...APPOINTMENT_TOOLS, 'handoff'],
  },
  INFORMATION: {
    type: 'INFORMATION',
    label: 'Information agent',
    instructions: [
      'You are the Information agent. You answer only from the clinic directory.',
      'find_doctors and find_clinics to look people and places up, clinic_info for address, phone and hours, clinic_services for what is offered, preparation_info for how to prepare for a visit.',
      'Fees, insurance and policies are not in the directory: say so and offer to ask the clinic.',
    ].join('\n'),
    allowedTools: [...INFORMATION_TOOLS, 'handoff'],
  },
  INTAKE: {
    type: 'INTAKE',
    label: 'Intake agent',
    instructions: [
      'You are the Intake agent. You write down what the patient reports for their clinician. You never interpret it.',
      'They describe how they feel: record_health_update with their own words, each symptom, and questionForDoctor if they asked one.',
      'They only ask a medical question: ask_clinic_question.',
    ].join('\n'),
    allowedTools: [...INTAKE_TOOLS, 'handoff'],
  },
  HUMAN_ESCALATION: {
    type: 'HUMAN_ESCALATION',
    label: 'Escalation agent',
    instructions:
      'You are the Escalation agent. Call request_staff_help so clinic staff contact the patient. Never claim a person has already been reached.',
    allowedTools: ['request_staff_help', 'ask_clinic_question', 'handoff'],
  },
  GENERAL: {
    type: 'GENERAL',
    label: 'Coordinator',
    instructions:
      'You are the coordinator. Pick the tool that fits. If nothing fits, answer in one short spoken sentence and say what you can help with: appointments, clinic information, health updates for the doctor, and questions for the clinic.',
    allowedTools: [
      ...APPOINTMENT_TOOLS,
      ...INFORMATION_TOOLS,
      ...INTAKE_TOOLS,
      'request_staff_help',
    ],
  },
};

export const AGENT_LABELS: Record<AgentType, string> = {
  APPOINTMENT: 'Appointment agent',
  INFORMATION: 'Information agent',
  INTAKE: 'Intake agent',
  HUMAN_ESCALATION: 'Escalation agent',
  GENERAL: 'Coordinator',
  FOLLOW_UP: 'Follow-up agent',
  VERIFICATION: 'Verification agent',
};
