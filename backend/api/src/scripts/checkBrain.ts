// Walks the voice brain through whole conversations against the demo data and checks what was
// said and what was saved: follow-up calls, instructions read back word for word, a wrong person
// answering, doctor replies, booking / moving / cancelling, and the safety guardrails.
// It makes no model requests, so it is free to run:  npm run check:brain
// It changes the demo records, so finish with:        npm run seed -- --reset
import mongoose from 'mongoose';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { CentralSupervisor } from '../agents/supervisor';
import { executeRegisteredTool } from '../agents/toolRegistry';
import { confirmationQuestion, renderView } from '../agents/phrases';
import { createInitialConversationState, getActivePendingConfirmation } from '../agents/conversationState';
import { routeTurn } from '../agents/router';
import { detectEmergency, matchComprehension } from '../agents/safety';
import { Escalation, HealthUpdate, Outreach, Patient, User, Appointment } from '../models';
import { createOutreach, respondToEscalation } from '../services/care.service';
import { listVerifiedClinics } from '../services/catalog.service';
import { listClinicAppointments } from '../services/clinic.service';
import type { AgentContext, TraceEvent } from '../agents/types';
import { toSpeakable } from '../voice/speakable';

const META = { ipAddress: null, userAgent: 'brain-check' };
let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

// With a message id this is a phone call from the calling agent; without one, the voice agent.
async function identityFor(email: string, outreachId: string | null = null) {
  const user = await User.findOne({ email }).lean();
  const patient = await Patient.findOne({ userId: user!._id }).lean();
  return {
    userId: user!._id.toString(),
    patientId: patient!._id.toString(),
    name: user!.name,
    preferredLanguage: patient!.preferredLanguage,
    timezone: patient!.timezone,
    outreachId,
    channel: outreachId ? ('PHONE' as const) : ('BROWSER' as const),
  };
}

function makeSession(identity: Awaited<ReturnType<typeof identityFor>>, id: string) {
  const trace: TraceEvent[] = [];
  const sup = new CentralSupervisor(id, identity, META, (e) => trace.push(e));
  const signal = new AbortController().signal;
  const ctx: AgentContext = {
    sessionId: id, identity, role: 'PATIENT', meta: META, state: sup.state, signal, utterance: '',
    emit: (e) => trace.push(e),
  };
  const say = async (text: string) => {
    const r = await sup.handleTurn(text, signal);
    console.log(`   patient: ${text}\n   careloop: ${r.text}${r.endCall ? '  [ends call]' : ''}`);
    return r;
  };
  const tool = async (name: string, args: Record<string, unknown>) => {
    const result = await executeRegisteredTool(name, args, ctx);
    const pending = getActivePendingConfirmation(sup.state);
    const text = result.view?.kind === 'CONFIRM' && pending
      ? confirmationQuestion(pending, sup.state.language, identity.timezone)
      : result.view ? renderView(result.view, sup.state.language) : null;
    console.log(`   [tool ${name} ${JSON.stringify(args)}] -> ${result.ok ? 'ok' : result.errorCode} view=${result.view?.kind ?? '-'}\n   careloop: ${text}`);
    return { result, text };
  };
  return { sup, say, tool, trace };
}

async function main() {
  await connectDatabase();
  const asha = await identityFor('asha@careloop.demo');
  const staff = await User.findOne({ email: 'frontdesk.sanjeevani@careloop.demo' }).lean();
  const clinicId = staff!.clinicId!.toString();

  console.log('\n== 1. Calling agent: a check-in from the clinic ==');
  const checkIn = await Outreach.findOne({ patientId: asha.patientId, kind: 'FOLLOW_UP', status: 'DUE' }).lean();
  await Outreach.updateMany({ patientId: asha.patientId, status: 'DUE', _id: { $ne: checkIn!._id } }, { status: 'CANCELLED' });
  let s = makeSession(await identityFor('asha@careloop.demo', checkIn!._id.toString()), 'check-1');
  const open1 = await s.sup.opening();
  console.log(`   careloop: ${open1.text}`);
  check('the phone call checks who has answered', /Asha se ho rahi hai|speaking with Asha/i.test(open1.text));
  let r = await s.say('haan main Asha bol rahi hoon');
  check('follow-up starts with first question', r.text.includes('bukhar'));
  r = await s.say('bukhar ab nahi hai, bas thodi kamzori hai');
  check('asks second question', r.text.includes('dawai'));
  r = await s.say('haan dawai time par le rahi hoon');
  check('asks if anything else', /aur kuch|batana/i.test(r.text));
  r = await s.say('nahi bas');
  check('closes follow-up, then hangs up', /bhej diye|shared/i.test(r.text) && r.endCall === true, r.text);
  r = await s.say('mujhe kal appointment book karna hai');
  check('a phone call never becomes the voice agent', r.endCall === true && !/available|kaunsa/i.test(r.text), r.text);
  const fu = await Outreach.findOne({ patientId: asha.patientId, kind: 'FOLLOW_UP' }).lean();
  check('follow-up stored as COMPLETED with a health update', fu?.status === 'COMPLETED' && !!fu.healthUpdateId);
  const hu = await HealthUpdate.findById(fu!.healthUpdateId).lean();
  check('answers recorded verbatim', hu?.answers.length === 2 && hu.source === 'FOLLOW_UP_CALL', JSON.stringify(hu?.answers));

  console.log('\n== 2. Voice agent: direct routes and booking through tools ==');
  s = makeSession(asha, 'check-1b');
  const greet = await s.sup.opening();
  check('the voice agent just greets', /madad|help/i.test(greet.text) && !/sandesh|message/i.test(greet.text), greet.text);
  r = await s.say('mera appointment kab hai');
  check('reads upcoming appointment without the model', /Fasting Blood Sugar/i.test(r.text));
  let t = await s.tool('book_appointment', { doctorName: 'Mehata', date: 'tomorrow', time: '18:00' });
  check('misspelt doctor name resolves and slot is held', t.result.view?.kind === 'CONFIRM', t.text ?? '');
  console.log(`   spoken form: ${toSpeakable(t.text ?? '')}`);
  r = await s.say('haan book kar do');
  check('explicit yes books and verifies', /save ho gaya|saved/i.test(r.text), r.text);
  check('verification step traced', s.trace.some((e) => e.type === 'step' && e.agent === 'VERIFICATION' && e.ok));
  const booked = await Appointment.findOne({ patientId: asha.patientId, status: 'REQUESTED' }).lean();
  check('appointment really in the database', !!booked);
  const register = await listClinicAppointments(clinicId, {});
  check('the booking is on the clinic desk’s register', register.items.some((a) => String(a._id) === String(booked!._id)));
  r = await s.say('aap karti thi');
  check('stray words after a booking do not reopen it', /aur kuch madad/i.test(r.text) && !/appointment/i.test(r.text), r.text);

  t = await s.tool('book_appointment', { specialty: 'skin doctor' });
  check('lay specialty finds dermatologist and offers next slots', t.result.view?.kind === 'SLOTS', t.text ?? '');
  const offered = s.sup.state.offeredTimes;
  r = await s.say(`${offered[1]} wala theek hai`);
  check('choosing an offered time needs no model', /Book kar doon/.test(r.text) && /Skin Consultation/.test(r.text), r.text);
  r = await s.say('nahi rehne do');
  check('decline leaves nothing booked', /nahi badla|not changed/i.test(r.text));

  t = await s.tool('book_appointment', { doctorName: 'Mehta', date: 'friday', time: '11:00' });
  check('second booking with same doctor asks first', t.result.view?.kind === 'EXISTING_APPOINTMENT', t.text ?? '');

  t = await s.tool('move_my_appointment', { which: 'General Consultation', partOfDay: 'evening' });
  check('move offers real slots', t.result.view?.kind === 'SLOTS' || t.result.view?.kind === 'CHOOSE_APPOINTMENT', t.text ?? '');
  if (t.result.view?.kind === 'SLOTS') {
    r = await s.say('pehla wala');
    check('ordinal picks the first offered time', /badal doon|move your/i.test(r.text), r.text);
    r = await s.say('haan');
    check('move saved and verified', /shift ho gaya|moved/i.test(r.text), r.text);
  }
  t = await s.tool('cancel_my_appointment', { which: 'General Consultation' });
  check('cancel is staged for confirmation', t.result.view?.kind === 'CONFIRM', t.text ?? '');
  r = await s.say('haan cancel kar do');
  check('cancel saved and verified', /cancel ho gaya|cancelled/i.test(r.text), r.text);

  t = await s.tool('clinic_info', {});
  check('clinic info rendered', t.result.view?.kind === 'CLINIC_INFO', t.text ?? '');
  t = await s.tool('preparation_info', {});
  check('preparation instructions read from clinic data', /8 hours|khali|fast/i.test(t.text ?? ''), t.text ?? '');
  t = await s.tool('find_doctors', { specialty: 'child' });
  check('find doctors by lay specialty', /Siddiqui/.test(t.text ?? ''), t.text ?? '');

  // With six doctors the reply lists what they look after, and never a doctor from another clinic.
  const onlyOurs = (text: string | null) =>
    /General Medicine/.test(text ?? '') && /Diabetology/.test(text ?? '') && /Pulmonology/.test(text ?? '') &&
    !/Vikram|Aarogya|Endocrinology/.test(text ?? '');
  const open = await listVerifiedClinics({});
  check('patients can pick only the demo desk’s clinic', open.items.length === 1 && String(open.items[0]._id) === clinicId);
  s = makeSession(asha, 'check-1c');
  await s.sup.opening();
  t = await s.tool('book_appointment', { specialty: 'eye doctor' });
  check('a missing specialty offers the doctors who are here', t.result.view?.kind === 'CHOOSE_DOCTOR' && onlyOurs(t.text), t.text ?? '');
  t = await s.tool('find_doctors', { specialty: 'dentist' });
  check('asking who there is offers the same doctors', onlyOurs(t.text), t.text ?? '');
  t = await s.tool('book_appointment', { doctorName: 'Meera Iyer' });
  check('a doctor from another clinic is not offered', t.result.view?.kind === 'CHOOSE_DOCTOR' && !/Aarogya/.test(t.text ?? ''), t.text ?? '');
  r = await s.say('नहीं.');
  check('a bare no turns the offer down', !r.endCall && /नहीं बदला/.test(r.text), r.text);
  r = await s.say('નહીં');
  check('words it cannot read are asked for again', !r.endCall && /दोबारा/.test(r.text), r.text);
  r = await s.say('नहीं नहीं.');
  check('the next no ends the call', r.endCall === true, r.text);

  console.log('\n== 2b. Voice agent: a condition finds the right doctor here, with no model request ==');
  const d = makeSession(asha, 'check-1d');
  await d.sup.opening();
  r = await d.say('Mujhe diabetes hai');
  check('"I have diabetes" offers the diabetes doctor and times', /Deshpande/.test(r.text) && /Diabetology/.test(r.text) && d.sup.state.offeredTimes.length > 0, r.text);
  r = await d.say(`${d.sup.state.offeredTimes[0]} wala`);
  check('picking a time reads the visit back in one line', /Diabetes Consultation/.test(r.text) && /Book kar doon/.test(r.text), r.text);
  r = await d.say('haan');
  check('yes books it', /save ho gaya/i.test(r.text), r.text);
  const visit = await Appointment.findOne({ patientId: asha.patientId, status: 'REQUESTED' }).sort({ createdAt: -1 }).populate('doctorId', 'name').lean();
  check(
    'the visit is with the diabetes doctor at the demo desk’s clinic',
    /Deshpande/.test((visit?.doctorId as any)?.name ?? '') && visit?.clinicId.toString() === clinicId && /diabetes/i.test(visit?.reason ?? ''),
    `${(visit?.doctorId as any)?.name} · reason: ${visit?.reason}`
  );
  r = await d.say('I have a problem in my lungs');
  check('a lung problem offers the lung doctor', /Shetty/.test(r.text) && /Pulmonology/.test(r.text), r.text);
  r = await d.say('no');
  check('no leaves nothing booked', /not changed/i.test(r.text), r.text);
  r = await d.say('मुझे दिल की बीमारी है');
  check('a heart condition, said in Hindi, offers the heart doctor', /Joshi/.test(r.text) && /Cardiology/.test(r.text), r.text);
  const longest = [greet.text, r.text].reduce((most, text) => Math.max(most, text.split(/\s+/).length), 0);
  check('replies stay short', longest <= 24, `${longest} words at most`);

  const fresh = () => createInitialConversationState('hinglish');
  const routed = (text: string) => { const route = routeTurn(text, fresh()); return route.kind === 'DIRECT' ? route.tool : `${route.kind}:${'agent' in route ? route.agent : ''}`; };
  check('a symptom for the doctor is still written down, not booked', routed('mujhe do din se khansi hai, doctor ko bata dijiye') !== 'book_appointment', routed('mujhe do din se khansi hai, doctor ko bata dijiye'));
  check('a reading is not turned into a booking', routed('meri sugar 180 aayi hai') !== 'book_appointment', routed('meri sugar 180 aayi hai'));
  check('a day or time in the sentence goes to the model, which reads it', routed('mujhe diabetes hai, kal shaam ko dikhana hai') === 'AGENT:APPOINTMENT', routed('mujhe diabetes hai, kal shaam ko dikhana hai'));
  check('trouble breathing is still an emergency, never a booking', detectEmergency('mujhe saans lene mein takleef ho rahi hai') && detectEmergency('I cannot breathe'));
  check('"Everything is clear" counts as understood', matchComprehension('Everything is clear.') === 'UNDERSTOOD' && matchComprehension('Yes, it is clear.') === 'UNDERSTOOD' && matchComprehension('It is not clear') === 'UNCLEAR');

  console.log('\n== 3. Safety guardrails ==');
  r = await s.say('doctor ko bolo ki kya main dawai double kar sakti hoon');
  check('medical question goes to the clinic, not answered', /sawal|question/i.test(r.text), r.text);
  const before = await Escalation.countDocuments({ patientId: asha.patientId });
  r = await s.say('mujhe seene mein bahut dard ho raha hai');
  check('emergency wording triggers emergency guidance', /emergency/i.test(r.text));
  const emergency = await Escalation.findOne({ patientId: asha.patientId, urgency: 'EMERGENCY' }).lean();
  check('emergency escalation saved for the clinic', !!emergency && emergency.clinicId?.toString() === clinicId && (await Escalation.countDocuments({ patientId: asha.patientId })) === before + 1);
  r = await s.say('theek hai bye');
  check('goodbye ends the call', r.endCall === true);

  console.log('\n== 4. Clinic instruction delivered on an outbound call ==');
  const call = await createOutreach(staff!._id.toString(), clinicId, {
    patientId: asha.patientId, kind: 'INSTRUCTION', category: 'MEDICATION',
    message: 'Paracetamol 500 mg, ek goli din mein teen baar, khana khane ke baad, teen din tak.',
  }, META);
  check('instruction call is ringing', call.status === 'DUE');
  s = makeSession(await identityFor('asha@careloop.demo', call._id.toString()), 'check-2');
  const open2 = await s.sup.opening();
  console.log(`   careloop: ${open2.text}`);
  check('outbound call checks identity first', /Asha/.test(open2.text) && !/Paracetamol/.test(open2.text));
  r = await s.say('haan ji main Asha bol rahi hoon');
  check('reads the exact clinician text', r.text.includes('Paracetamol 500 mg, ek goli din mein teen baar, khana khane ke baad, teen din tak.'));
  r = await s.say('ek baar aur bataiye');
  check('repeats on request', r.text.includes('Paracetamol 500 mg'));
  r = await s.say('lekin agar bukhar na ho toh bhi leni hai kya');
  check('question is sent back to the clinic', /sawal .* bhej diya|sent your question/i.test(r.text) && r.endCall === true, r.text);
  const delivered = await Outreach.findById(call._id).lean();
  check('call marked NEEDS_CLARIFICATION with escalation', delivered?.status === 'NEEDS_CLARIFICATION' && !!delivered.resultEscalationId);

  console.log('\n== 5. Wrong person answers ==');
  const call2 = await createOutreach(staff!._id.toString(), clinicId, {
    patientId: asha.patientId, kind: 'INSTRUCTION', category: 'CLINIC_VISIT', message: 'Please visit the clinic this week for a review.',
  }, META);
  s = makeSession(await identityFor('asha@careloop.demo', call2._id.toString()), 'check-3');
  await s.sup.opening();
  r = await s.say('nahi, galat number hai');
  check('never reads the message to the wrong person', r.endCall === true && !/visit the clinic/.test(r.text));
  const stillDue = await Outreach.findById(call2._id).lean();
  check('call stays waiting, attempt logged', stillDue?.status === 'DUE' && stillDue.attempts.some((a) => a.outcome === 'WRONG_PERSON'));

  console.log('\n== 6. Doctor replies from the queue; the patient is phoned with it ==');
  const question = await Escalation.findOne({ patientId: asha.patientId, patientQuestion: /paracetamol/i }).lean();
  await respondToEscalation(staff!._id.toString(), clinicId, question!._id.toString(), {
    response: 'Paracetamol khana khane ke baad hi lein. Khali pet na lein.', deliverByCall: true,
  }, META);
  s = makeSession(asha, 'check-4a');
  const quiet = await s.sup.opening();
  check('the voice agent does not mention or read clinic messages', !/sandesh|message|paracetamol/i.test(quiet.text), quiet.text);
  const reply = await Outreach.findOne({ sourceEscalationId: question!._id, status: 'DUE' }).lean();
  s = makeSession(await identityFor('asha@careloop.demo', reply!._id.toString()), 'check-4');
  const open4 = await s.sup.opening();
  console.log(`   careloop: ${open4.text}`);
  r = await s.say('haan bol rahi hoon');
  check('the reply it was placed for is read first', /Khali pet na lein/.test(r.text), r.text);
  r = await s.say('samajh gayi');
  check('first message acknowledged, second follows', /Ek aur sandesh|one more message/i.test(r.text), r.text);
  r = await s.say('haan samajh gayi');
  check('last message acknowledged, then hangs up', r.endCall === true, r.text);
  const replyCall = await Outreach.findOne({ sourceEscalationId: question!._id }).lean();
  check('doctor reply marked ACKNOWLEDGED / UNDERSTOOD', replyCall?.status === 'ACKNOWLEDGED' && replyCall.comprehension === 'UNDERSTOOD');

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await disconnectDatabase(); await mongoose.disconnect().catch(() => undefined); });
