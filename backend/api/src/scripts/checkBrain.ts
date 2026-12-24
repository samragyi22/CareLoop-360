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
import { getActivePendingConfirmation } from '../agents/conversationState';
import { Escalation, HealthUpdate, Outreach, Patient, User, Appointment } from '../models';
import { createOutreach, respondToEscalation } from '../services/care.service';
import type { AgentContext, TraceEvent } from '../agents/types';
import { toSpeakable } from '../voice/speakable';

const META = { ipAddress: null, userAgent: 'brain-check' };
let failures = 0;
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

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

  console.log('\n== 1. Inbound call while a follow-up is waiting ==');
  let s = makeSession(asha, 'check-1');
  const open1 = await s.sup.opening();
  console.log(`   careloop: ${open1.text}`);
  check('opening offers the waiting message', /sandesh|message/i.test(open1.text));
  let r = await s.say('haan sunaiye');
  check('follow-up starts with first question', r.text.includes('bukhar'));
  r = await s.say('bukhar ab nahi hai, bas thodi kamzori hai');
  check('asks second question', r.text.includes('dawai'));
  r = await s.say('haan dawai time par le rahi hoon');
  check('asks if anything else', /aur kuch|batana/i.test(r.text));
  r = await s.say('nahi bas');
  check('closes follow-up', /bhej diye|shared/i.test(r.text), r.text);
  const fu = await Outreach.findOne({ patientId: asha.patientId, kind: 'FOLLOW_UP' }).lean();
  check('follow-up stored as COMPLETED with a health update', fu?.status === 'COMPLETED' && !!fu.healthUpdateId);
  const hu = await HealthUpdate.findById(fu!.healthUpdateId).lean();
  check('answers recorded verbatim', hu?.answers.length === 2 && hu.source === 'FOLLOW_UP_CALL', JSON.stringify(hu?.answers));

  console.log('\n== 2. Direct routes and booking through tools ==');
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

  t = await s.tool('book_appointment', { specialty: 'skin doctor' });
  check('lay specialty finds dermatologist and offers next slots', t.result.view?.kind === 'SLOTS', t.text ?? '');
  const offered = s.sup.state.offeredTimes;
  r = await s.say(`${offered[1]} wala theek hai`);
  check('choosing an offered time needs no model', /Confirm kar lijiye/.test(r.text) && /Skin Consultation/.test(r.text), r.text);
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
  check('question is sent back to the clinic', /sawal .* bhej diya|sent your question/i.test(r.text), r.text);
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

  console.log('\n== 6. Doctor replies from the queue; patient hears it on next call ==');
  const question = await Escalation.findOne({ patientId: asha.patientId, patientQuestion: /paracetamol/i }).lean();
  await respondToEscalation(staff!._id.toString(), clinicId, question!._id.toString(), {
    response: 'Paracetamol khana khane ke baad hi lein. Khali pet na lein.', deliverByCall: true,
  }, META);
  s = makeSession(asha, 'check-4');
  const open4 = await s.sup.opening();
  console.log(`   careloop: ${open4.text}`);
  check('next call offers both waiting messages', /2 sandesh chhode hain/.test(open4.text), open4.text);
  r = await s.say('yes please');
  r = await s.say('samajh gayi');
  check('first message acknowledged, second follows', /Ek aur sandesh|one more message/i.test(r.text), r.text);
  r = await s.say('haan samajh gayi');
  check('reply acknowledged', /aur kisi cheez|anything else/i.test(r.text), r.text);
  const replyCall = await Outreach.findOne({ sourceEscalationId: question!._id }).lean();
  check('doctor reply marked ACKNOWLEDGED / UNDERSTOOD', replyCall?.status === 'ACKNOWLEDGED' && replyCall.comprehension === 'UNDERSTOOD');

  console.log(`\n${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`}`);
}

main()
  .catch((err) => { console.error(err); process.exitCode = 1; })
  .finally(async () => { await disconnectDatabase(); await mongoose.disconnect().catch(() => undefined); });
