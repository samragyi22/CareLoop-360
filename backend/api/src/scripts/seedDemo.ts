// Fills an empty CareLoop with a believable clinic day so every screen has something to show.
//   npm run seed          creates the demo data if it is not there
//   npm run seed -- --reset   removes the demo data first, then recreates it
// Only records owned by the demo accounts (emails ending in @careloop.demo) are ever touched.
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { localDate } from '../agents/conversationState';
import {
  Appointment,
  AuditLog,
  Availability,
  Caregiver,
  Clinic,
  Consent,
  CONSENT_PURPOSES,
  Doctor,
  Escalation,
  HealthUpdate,
  Interaction,
  Outreach,
  Patient,
  RefreshToken,
  Service,
  SlotLock,
  Task,
  User,
} from '../models';
import type { InteractionOutcomeType } from '../models/Interaction';
import { updateClinicAppointmentStatus } from '../services/clinic.service';
import { requestPatientAppointment } from '../services/patient.service';
import { getAvailableSlotsForDate, zonedDateTimeToUtc } from '../utils/schedule';

const DEMO_DOMAIN = '@careloop.demo';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CareLoop@2026';
const TZ = 'Asia/Kolkata';
const META = { ipAddress: null, userAgent: 'seed-script' };
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

const CLINICS = [
  {
    name: 'City Health Clinic',
    verificationStatus: 'VERIFIED' as const,
    address: {
      street: '14, 12th Main Road, Indiranagar',
      city: 'Bengaluru',
      state: 'Karnataka',
      postalCode: '560038',
      country: 'India',
    },
    contactDetails: { phone: '+91 80 4123 9900', email: 'frontdesk@cityhealth.demo' },
    staff: { name: 'Nisha Thomas', email: `frontdesk.sanjeevani${DEMO_DOMAIN}` },
    doctors: [
      { name: 'Dr. Ananya Mehta', specialty: 'General Medicine' },
      { name: 'Dr. Rohan Kapoor', specialty: 'Dermatology' },
      { name: 'Dr. Farah Siddiqui', specialty: 'Pediatrics' },
      // One clinic covers the common needs, so a patient who says "I have diabetes" or "it is my
      // lungs" is offered a doctor here and the booking shows on this clinic's desk.
      { name: 'Dr. Kavita Deshpande', specialty: 'Diabetology' },
      { name: 'Dr. Arvind Shetty', specialty: 'Pulmonology' },
      { name: 'Dr. Neha Joshi', specialty: 'Cardiology' },
    ],
    services: [
      {
        name: 'General Consultation',
        specialty: 'General Medicine',
        durationMinutes: 20,
        description: 'Routine visit for fever, cough, blood pressure and everyday health concerns.',
        preparationInstructions: 'Bring your current medicines and any reports from the last six months.',
      },
      {
        name: 'Fasting Blood Sugar Test',
        specialty: 'General Medicine',
        durationMinutes: 20,
        description: 'Blood sample taken in the morning after an overnight fast.',
        preparationInstructions:
          'Do not eat or drink anything except water for 8 hours before the test. Take your usual medicines only after the sample is collected.',
      },
      {
        name: 'Skin Consultation',
        specialty: 'Dermatology',
        durationMinutes: 20,
        description: 'Rashes, acne, hair and nail concerns.',
        preparationInstructions: 'Do not apply creams or make-up on the affected area on the day of the visit.',
      },
      {
        name: 'Child Health Check-up',
        specialty: 'Pediatrics',
        durationMinutes: 30,
        description: 'Growth, vaccination review and general check-up for children.',
        preparationInstructions: 'Bring the vaccination card.',
      },
      {
        name: 'Diabetes Consultation',
        specialty: 'Diabetology',
        durationMinutes: 20,
        description: 'Review of sugar readings, medicines and diet for diabetes and thyroid.',
        preparationInstructions: 'Bring your sugar readings and the medicines you take.',
      },
      {
        name: 'Chest and Lung Consultation',
        specialty: 'Pulmonology',
        durationMinutes: 20,
        description: 'Asthma, long-running cough and other lung concerns.',
        preparationInstructions: 'Bring any chest X-ray and the inhalers you use.',
      },
      {
        name: 'Heart Check-up',
        specialty: 'Cardiology',
        durationMinutes: 30,
        description: 'Blood pressure and heart health review.',
        preparationInstructions: 'Bring previous ECG or echo reports if you have them.',
      },
    ],
  },
  {
    name: 'Aarogya Heart & Diabetes Centre',
    // Waiting for the admin's approval. Patients are offered verified clinics only, so every visit
    // they book appears at the clinic desk the demo login opens.
    verificationStatus: 'PENDING' as const,
    address: {
      street: '3rd Floor, Lotus Court, Baner Road',
      city: 'Pune',
      state: 'Maharashtra',
      postalCode: '411045',
      country: 'India',
    },
    contactDetails: { phone: '+91 20 6710 4455', email: 'desk@aarogya.demo' },
    staff: { name: 'Suresh Kulkarni', email: `desk.aarogya${DEMO_DOMAIN}` },
    doctors: [
      { name: 'Dr. Vikram Rao', specialty: 'Cardiology' },
      { name: 'Dr. Meera Iyer', specialty: 'Endocrinology' },
    ],
    services: [
      {
        name: 'Cardiology Consultation',
        specialty: 'Cardiology',
        durationMinutes: 30,
        description: 'Assessment of blood pressure, chest symptoms and heart health.',
        preparationInstructions: 'Bring previous ECG and echo reports if you have them.',
      },
      {
        name: 'Diabetes Review',
        specialty: 'Endocrinology',
        durationMinutes: 20,
        description: 'Review of sugar readings and treatment plan.',
        preparationInstructions: 'Bring your sugar diary or glucometer.',
      },
    ],
  },
];

const PATIENTS = [
  {
    name: 'Asha Verma',
    email: `asha${DEMO_DOMAIN}`,
    phone: '+91 98450 11223',
    preferredLanguage: 'hi-en',
    caregiver: { name: 'Rahul Verma', relationship: 'Son', phone: '+91 98450 44556' },
  },
  { name: 'Imran Sheikh', email: `imran${DEMO_DOMAIN}`, phone: '+91 99000 78654', preferredLanguage: 'en' },
  { name: 'Lakshmi Nair', email: `lakshmi${DEMO_DOMAIN}`, phone: '+91 97410 33218', preferredLanguage: 'en' },
  { name: 'Gurpreet Singh', email: `gurpreet${DEMO_DOMAIN}`, phone: '+91 98110 90871', preferredLanguage: 'hi' },
];

async function removeDemoData(): Promise<void> {
  const users = await User.find({ email: { $regex: `${DEMO_DOMAIN.replace('.', '\\.')}$` } })
    .select('_id clinicId')
    .lean();
  const userIds = users.map((u) => u._id);
  const patients = await Patient.find({ userId: { $in: userIds } }).select('_id').lean();
  const patientIds = patients.map((p) => p._id);
  // Also found through the demo staff, so a clinic seeded under an earlier name is not left behind.
  // Its ".demo" address keeps a real clinic that a demo account was moved to out of this.
  const staffedIds = users.flatMap((u) => (u.clinicId ? [u.clinicId] : []));
  const clinics = await Clinic.find({
    $or: [
      { name: { $in: CLINICS.map((c) => c.name) } },
      { _id: { $in: staffedIds }, 'contactDetails.email': /\.demo$/ },
    ],
  })
    .select('_id')
    .lean();
  const clinicIds = clinics.map((c) => c._id);
  const doctors = await Doctor.find({ clinicId: { $in: clinicIds } }).select('_id').lean();

  await Promise.all([
    SlotLock.deleteMany({ doctorId: { $in: doctors.map((d) => d._id) } }),
    Appointment.deleteMany({ $or: [{ clinicId: { $in: clinicIds } }, { patientId: { $in: patientIds } }] }),
    Availability.deleteMany({ clinicId: { $in: clinicIds } }),
    Service.deleteMany({ clinicId: { $in: clinicIds } }),
    Doctor.deleteMany({ clinicId: { $in: clinicIds } }),
    Outreach.deleteMany({ $or: [{ clinicId: { $in: clinicIds } }, { patientId: { $in: patientIds } }] }),
    Escalation.deleteMany({ patientId: { $in: patientIds } }),
    HealthUpdate.deleteMany({ patientId: { $in: patientIds } }),
    Interaction.deleteMany({ patientId: { $in: patientIds } }),
    Task.deleteMany({ clinicId: { $in: clinicIds } }),
    Caregiver.deleteMany({ patientId: { $in: patientIds } }),
    Consent.deleteMany({ patientId: { $in: patientIds } }),
    RefreshToken.deleteMany({ userId: { $in: userIds } }),
    AuditLog.deleteMany({ actorUserId: { $in: userIds } }),
  ]);
  await Promise.all([
    Patient.deleteMany({ _id: { $in: patientIds } }),
    User.deleteMany({ _id: { $in: userIds } }),
    Clinic.deleteMany({ _id: { $in: clinicIds } }),
  ]);
}

async function firstOpenSlot(doctorId: string, clinicId: string, minutes: number, fromOffset: number, hint?: string) {
  for (let i = fromOffset; i < fromOffset + 10; i++) {
    const dateStr = localDate(TZ, i);
    const slots = await getAvailableSlotsForDate({ clinicId, doctorId, dateStr, durationMinutes: minutes });
    if (slots.length === 0) continue;
    return slots.find((s) => s.displayTime === hint) ?? slots[0];
  }
  throw new Error('No open slot found while seeding');
}

async function main(): Promise<void> {
  const reset = process.argv.includes('--reset');
  await connectDatabase();

  const existing = await User.exists({ email: `admin${DEMO_DOMAIN}` });
  if (existing && !reset) {
    console.log('Demo data is already present. Run "npm run seed -- --reset" to rebuild it.');
    printLogins();
    return;
  }
  if (reset) {
    await removeDemoData();
    console.log('Removed previous demo data.');
  }

  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  await User.create({
    name: 'Kavya Reddy',
    email: `admin${DEMO_DOMAIN}`,
    phone: null,
    passwordHash,
    role: 'ADMIN',
    status: 'ACTIVE',
    clinicId: null,
  });

  const built: Array<{
    clinicId: string;
    staffId: string;
    doctors: Array<{ id: string; name: string; specialty: string }>;
    services: Array<{ id: string; name: string; specialty: string; durationMinutes: number }>;
  }> = [];

  for (const spec of CLINICS) {
    const clinic = await Clinic.create({
      name: spec.name,
      address: spec.address,
      contactDetails: spec.contactDetails,
      verificationStatus: spec.verificationStatus,
    });
    const staff = await User.create({
      name: spec.staff.name,
      email: spec.staff.email,
      phone: null,
      passwordHash,
      role: 'CLINIC_STAFF',
      status: 'ACTIVE',
      clinicId: clinic._id,
    });
    const doctors = await Doctor.insertMany(spec.doctors.map((d) => ({ ...d, clinicId: clinic._id, active: true })));
    const services = await Service.insertMany(spec.services.map((s) => ({ ...s, clinicId: clinic._id, active: true })));

    // Monday to Saturday, a morning and an evening session, as most Indian OPDs run.
    const windows = [];
    for (const doctor of doctors) {
      for (let day = 1; day <= 6; day++) {
        windows.push(
          { clinicId: clinic._id, doctorId: doctor._id, dayOfWeek: day, startTime: '09:30', endTime: '13:00', slotDurationMinutes: 30, timezone: TZ, active: true },
          { clinicId: clinic._id, doctorId: doctor._id, dayOfWeek: day, startTime: '17:00', endTime: '20:00', slotDurationMinutes: 30, timezone: TZ, active: true }
        );
      }
    }
    await Availability.insertMany(windows);

    built.push({
      clinicId: clinic._id.toString(),
      staffId: staff._id.toString(),
      doctors: doctors.map((d) => ({ id: d._id.toString(), name: d.name, specialty: d.specialty })),
      services: services.map((s) => ({
        id: s._id.toString(),
        name: s.name,
        specialty: s.specialty,
        durationMinutes: s.durationMinutes,
      })),
    });
  }

  const patients: Array<{ userId: string; patientId: string; name: string }> = [];
  for (const spec of PATIENTS) {
    const user = await User.create({
      name: spec.name,
      email: spec.email,
      phone: spec.phone,
      passwordHash,
      role: 'PATIENT',
      status: 'ACTIVE',
      clinicId: null,
    });
    const patient = await Patient.create({
      userId: user._id,
      preferredLanguage: spec.preferredLanguage,
      timezone: TZ,
    });
    const now = new Date();
    await Consent.insertMany(
      CONSENT_PURPOSES.map((consentPurpose) => ({
        patientId: patient._id,
        consentPurpose,
        communicationChannel: 'BROWSER_VOICE',
        status: 'GRANTED',
        grantedAt: now,
        revokedAt: null,
      }))
    );
    if (spec.caregiver) {
      await Caregiver.create({ patientId: patient._id, ...spec.caregiver, canReceiveUpdates: true, canManageAppointments: false });
    }
    patients.push({ userId: user._id.toString(), patientId: patient._id.toString(), name: spec.name });
  }

  const [cityHealth] = built;
  const [asha, imran, lakshmi, gurpreet] = patients;
  const mehta = cityHealth.doctors[0];
  const kapoor = cityHealth.doctors[1];
  const siddiqui = cityHealth.doctors[2];
  const consult = cityHealth.services.find((s) => s.name === 'General Consultation')!;
  const sugar = cityHealth.services.find((s) => s.name === 'Fasting Blood Sugar Test')!;
  const skin = cityHealth.services.find((s) => s.name === 'Skin Consultation')!;
  const child = cityHealth.services.find((s) => s.name === 'Child Health Check-up')!;

  // A visit Asha has already had, which today's follow-up refers back to.
  const lastVisit = zonedDateTimeToUtc(localDate(TZ, -4), '10:30', TZ);
  await Appointment.create({
    patientId: asha.patientId,
    clinicId: cityHealth.clinicId,
    doctorId: mehta.id,
    serviceId: consult.id,
    appointmentDate: lastVisit,
    endDate: new Date(lastVisit.getTime() + consult.durationMinutes * 60_000),
    durationMinutes: consult.durationMinutes,
    timezone: TZ,
    status: 'COMPLETED',
    confirmationStatus: 'CLINIC_CONFIRMED',
    reason: 'Fever and body ache for three days',
  });

  const book = async (
    patient: { userId: string; patientId: string },
    doctor: { id: string },
    service: { id: string; durationMinutes: number },
    dayOffset: number,
    reason: string,
    confirm: boolean,
    hint?: string
  ) => {
    const slot = await firstOpenSlot(doctor.id, cityHealth.clinicId, service.durationMinutes, dayOffset, hint);
    const appt = await requestPatientAppointment(
      patient.userId,
      patient.patientId,
      { clinicId: cityHealth.clinicId, doctorId: doctor.id, serviceId: service.id, appointmentDate: slot.start, timezone: TZ, reason },
      META
    );
    if (confirm) {
      await updateClinicAppointmentStatus(cityHealth.staffId, cityHealth.clinicId, appt._id.toString(), { status: 'CONFIRMED' }, META);
    }
    return appt;
  };

  // Asha's sugar test tomorrow is confirmed, so the scheduler will place a reminder call for it.
  await book(asha, mehta, sugar, 1, 'Doctor asked for a fasting sugar test', true, '09:30');
  await book(imran, kapoor, skin, 0, 'Itchy rash on forearm', true);
  await book(lakshmi, siddiqui, child, 0, 'Vaccination review for daughter', true);
  await book(gurpreet, mehta, consult, 0, 'Blood pressure follow-up', true);
  await book(imran, mehta, consult, 1, 'Cough for a week', false);
  await book(lakshmi, kapoor, skin, 2, 'Follow-up for acne treatment', false);

  // What CareLoop has already heard and passed on.
  await HealthUpdate.create({
    patientId: asha.patientId,
    clinicId: cityHealth.clinicId,
    source: 'VOICE_CALL',
    summary: 'Bukhar kal raat se nahi aaya, lekin kamzori abhi bhi hai aur bhookh kam lag rahi hai.',
    symptoms: [
      { name: 'Weakness', severity: 'MODERATE', duration: '4 days' },
      { name: 'Low appetite', severity: 'MILD', duration: '2 days' },
    ],
    voiceSessionId: 'seed-call-asha-1',
    createdAt: new Date(Date.now() - 20 * HOUR),
  });
  await Escalation.create({
    patientId: asha.patientId,
    clinicId: cityHealth.clinicId,
    voiceSessionId: 'seed-call-asha-1',
    reasonCategory: 'CLINICAL_QUESTION',
    urgency: 'MEDIUM',
    summary: 'Patient has a question for the clinician.',
    patientQuestion: 'Kya main paracetamol khali pet le sakti hoon, ya khana khane ke baad hi leni chahiye?',
    status: 'OPEN',
    createdAt: new Date(Date.now() - 19 * HOUR),
  });
  await Escalation.create({
    patientId: gurpreet.patientId,
    clinicId: cityHealth.clinicId,
    voiceSessionId: 'seed-call-gurpreet-1',
    reasonCategory: 'STAFF_REQUEST',
    urgency: 'LOW',
    summary: 'Patient asked to be contacted by clinic staff.',
    patientQuestion: 'I need a copy of my last prescription for my insurance claim.',
    status: 'OPEN',
    createdAt: new Date(Date.now() - 3 * HOUR),
  });
  await Interaction.create({
    patientId: asha.patientId,
    clinicId: cityHealth.clinicId,
    voiceSessionId: 'seed-call-asha-1',
    direction: 'INBOUND',
    startedAt: new Date(Date.now() - 20 * HOUR),
    endedAt: new Date(Date.now() - 20 * HOUR + 148_000),
    durationMs: 148_000,
    turnCount: 6,
    language: 'hinglish',
    agents: ['INTAKE'],
    steps: [
      { at: new Date(Date.now() - 20 * HOUR + 40_000), agent: 'INTAKE', tool: 'record_health_update', ok: true, label: 'Health update added to the patient’s timeline' },
      { at: new Date(Date.now() - 20 * HOUR + 95_000), agent: 'INTAKE', tool: 'ask_clinic_question', ok: true, label: 'Question added to the clinic’s response queue' },
    ],
    outcomes: [
      { type: 'HEALTH_UPDATE_RECORDED', refId: null, label: 'Reported weakness and low appetite after fever' },
      { type: 'QUESTION_FOR_CLINIC', refId: null, label: 'Asked whether paracetamol can be taken on an empty stomach' },
    ],
    summary: 'Reported weakness and low appetite after fever · Asked whether paracetamol can be taken on an empty stomach',
    transcript: [],
    endReason: 'client_ended',
  });

  // Dr. Mehta's check-in after the fever visit: ringing now, so Asha sees CareLoop calling.
  const now = new Date();
  await Outreach.create({
    patientId: asha.patientId,
    clinicId: cityHealth.clinicId,
    doctorId: mehta.id,
    createdByUserId: cityHealth.staffId,
    kind: 'FOLLOW_UP',
    category: 'GENERAL',
    questions: ['Aapka bukhar ab kaisa hai?', 'Kya aap dawai samay par le pa rahi hain?'],
    scheduledFor: now,
    expiresAt: new Date(now.getTime() + 3 * DAY),
    status: 'DUE',
  });
  await Outreach.create({
    patientId: gurpreet.patientId,
    clinicId: cityHealth.clinicId,
    doctorId: mehta.id,
    createdByUserId: cityHealth.staffId,
    kind: 'INSTRUCTION',
    category: 'MEDICATION',
    message: 'Please continue the blood pressure tablet once every morning after breakfast, and note your reading each evening.',
    scheduledFor: new Date(now.getTime() - 4 * DAY),
    expiresAt: new Date(now.getTime() - DAY),
    status: 'MISSED',
    attempts: [{ at: new Date(now.getTime() - 3 * DAY), outcome: 'DECLINED', voiceSessionId: null }],
  });
  await Task.create({
    clinicId: cityHealth.clinicId,
    patientId: gurpreet.patientId,
    title: 'Phone Gurpreet about his blood pressure tablets',
    note: 'CareLoop could not reach him for three days.',
    dueAt: new Date(now.getTime() + 6 * HOUR),
    createdByUserId: cityHealth.staffId,
  });

  // A fortnight of earlier calls, so the figures and charts have something to show on day one.
  type Past = [number, number, { patientId: string }, 'INBOUND' | 'OUTBOUND', number, string, InteractionOutcomeType | null, string];
  const earlier: Past[] = [
    [12, 10, imran, 'INBOUND', 95, 'en', 'APPOINTMENT_REQUESTED', 'Requested a skin consultation by voice'],
    [11, 18, lakshmi, 'INBOUND', 142, 'en', 'APPOINTMENT_REQUESTED', 'Requested a child health check-up by voice'],
    [10, 11, gurpreet, 'INBOUND', 77, 'hi', null, 'Asked about consulting hours'],
    [9, 9, asha, 'INBOUND', 120, 'hinglish', 'APPOINTMENT_REQUESTED', 'Requested a general consultation by voice'],
    [9, 17, gurpreet, 'OUTBOUND', 64, 'hi', 'MESSAGE_DELIVERED', 'Heard and understood a message about blood pressure readings'],
    [8, 12, imran, 'INBOUND', 58, 'en', 'APPOINTMENT_RESCHEDULED', 'Moved an appointment to the evening'],
    [7, 10, lakshmi, 'OUTBOUND', 88, 'en', 'FOLLOW_UP_COMPLETED', 'Answered a check-in after the vaccination visit'],
    [6, 19, asha, 'INBOUND', 133, 'hinglish', 'HEALTH_UPDATE_RECORDED', 'Reported fever and body ache'],
    [5, 9, gurpreet, 'INBOUND', 101, 'hi', 'QUESTION_FOR_CLINIC', 'Asked whether to keep taking a tablet while travelling'],
    [3, 16, imran, 'OUTBOUND', 52, 'en', 'MESSAGE_DELIVERED', 'Heard and understood how to use the prescribed cream'],
    [2, 10, lakshmi, 'INBOUND', 69, 'en', 'APPOINTMENT_CANCELLED', 'Cancelled a follow-up visit'],
    [1, 18, gurpreet, 'INBOUND', 110, 'hi', 'STAFF_HELP_REQUESTED', 'Asked for a copy of a prescription'],
  ];
  await Interaction.insertMany(
    earlier.map(([daysAgo, hour, who, direction, seconds, language, outcome, label], index) => {
      const startedAt = zonedDateTimeToUtc(localDate(TZ, -daysAgo), `${String(hour).padStart(2, '0')}:${String((index * 7) % 60).padStart(2, '0')}`, TZ);
      const saves = outcome?.startsWith('APPOINTMENT_') ?? false;
      return {
        patientId: who.patientId,
        clinicId: cityHealth.clinicId,
        voiceSessionId: `seed-history-${index}`,
        direction,
        startedAt,
        endedAt: new Date(startedAt.getTime() + seconds * 1000),
        durationMs: seconds * 1000,
        turnCount: Math.max(2, Math.round(seconds / 22)),
        language,
        agents: direction === 'OUTBOUND' ? ['FOLLOW_UP'] : saves ? ['APPOINTMENT', 'VERIFICATION'] : ['INFORMATION'],
        steps: saves
          ? [
              { at: startedAt, agent: 'APPOINTMENT', tool: 'book_appointment', ok: true, label: 'Found an open time and read it back' },
              { at: startedAt, agent: 'VERIFICATION', tool: 'verify_saved_record', ok: true, label: 'Change found in clinic records' },
            ]
          : [],
        outcomes: outcome ? [{ type: outcome, refId: null, label }] : [],
        summary: outcome ? label : 'Conversation only. Nothing was changed.',
        transcript: [],
        endReason: 'client_ended',
      };
    })
  );

  // Two clinic calls that went through, and a question that was answered the same morning.
  const delivered = (daysAgo: number) => zonedDateTimeToUtc(localDate(TZ, -daysAgo), '16:05', TZ);
  await Outreach.create({
    patientId: imran.patientId,
    clinicId: cityHealth.clinicId,
    doctorId: kapoor.id,
    createdByUserId: cityHealth.staffId,
    kind: 'INSTRUCTION',
    category: 'MEDICATION',
    message: 'Apply the cream in a thin layer twice a day, morning and night, for seven days. Stop and call us if the skin burns.',
    scheduledFor: delivered(3),
    expiresAt: new Date(delivered(3).getTime() + 3 * DAY),
    status: 'ACKNOWLEDGED',
    comprehension: 'UNDERSTOOD',
    patientResponse: 'Said they understood',
    deliveredAt: delivered(3),
    attempts: [{ at: delivered(3), outcome: 'ANSWERED', voiceSessionId: 'seed-history-9' }],
  });
  const checkIn = await HealthUpdate.create({
    patientId: lakshmi.patientId,
    clinicId: cityHealth.clinicId,
    source: 'FOLLOW_UP_CALL',
    summary: 'No fever after the vaccine. The arm was sore for a day. She is eating and sleeping normally.',
    answers: [
      { question: 'Has your daughter had any fever since the vaccination?', answer: 'No fever after the vaccine.' },
      { question: 'Is the injection site swollen or painful?', answer: 'The arm was sore for a day, it is fine now.' },
    ],
    voiceSessionId: 'seed-history-6',
    reviewedAt: delivered(6),
    createdAt: delivered(7),
  });
  await Outreach.create({
    patientId: lakshmi.patientId,
    clinicId: cityHealth.clinicId,
    doctorId: siddiqui.id,
    createdByUserId: cityHealth.staffId,
    kind: 'FOLLOW_UP',
    category: 'GENERAL',
    questions: [
      'Has your daughter had any fever since the vaccination?',
      'Is the injection site swollen or painful?',
    ],
    scheduledFor: delivered(7),
    expiresAt: new Date(delivered(7).getTime() + 3 * DAY),
    status: 'COMPLETED',
    patientResponse: '2 answer(s) recorded',
    deliveredAt: delivered(7),
    healthUpdateId: checkIn._id,
    attempts: [{ at: delivered(7), outcome: 'ANSWERED', voiceSessionId: 'seed-history-6' }],
  });
  const asked = zonedDateTimeToUtc(localDate(TZ, -5), '09:20', TZ);
  await Escalation.create({
    patientId: gurpreet.patientId,
    clinicId: cityHealth.clinicId,
    voiceSessionId: 'seed-history-8',
    reasonCategory: 'CLINICAL_QUESTION',
    urgency: 'MEDIUM',
    summary: 'Patient has a question for the clinician.',
    patientQuestion: 'Main do din ke liye bahar ja raha hoon. Kya BP ki goli roz leni hai ya chhod sakta hoon?',
    status: 'RESOLVED',
    response: 'Goli roz leni hai, safar mein bhi. Ek bhi din na chhodein.',
    respondedByUserId: cityHealth.staffId,
    respondedAt: new Date(asked.getTime() + 95 * 60_000),
    resolvedAt: new Date(asked.getTime() + 95 * 60_000),
    createdAt: asked,
  });

  console.log('Demo data created.');
  printLogins();
}

function printLogins(): void {
  console.log('\nSign in at http://localhost:5173/login with:');
  console.log(`  Patient       asha${DEMO_DOMAIN}`);
  console.log(`  Clinic staff  frontdesk.sanjeevani${DEMO_DOMAIN}`);
  console.log(`  Admin         admin${DEMO_DOMAIN}`);
  console.log(`  Password for all three: ${PASSWORD}\n`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.stack : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
    await mongoose.disconnect().catch(() => undefined);
  });
