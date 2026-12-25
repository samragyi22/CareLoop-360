// The Follow-up agent: calls CareLoop makes for the clinic. A clinician's words are read out
// exactly as written, then the patient is asked whether they understood. Anything the patient asks
// goes back to the clinic; CareLoop never answers for the clinician. The whole flow is scripted, so
// it needs no model request and cannot drift from what was approved.
import { Appointment } from '../models/Appointment';
import { Escalation } from '../models/Escalation';
import { Outreach, type IOutreach, type OutreachAttemptOutcome } from '../models/Outreach';
import { recordAuditLog } from '../services/audit.service';
import { say, sayWhen } from './phrases';
import { isTooBriefToJudge, leansYesNo, matchComprehension, matchYesNo, saysNothingMore } from './safety';
import { logEscalation, saveHealthUpdate } from './toolRegistry';
import type { AgentContext, CompactAppointment, ReplyLanguage } from './types';

const MAX_ITEMS_PER_CALL = 3;
const MAX_REPEATS = 2;

interface ScriptItem {
  outreach: IOutreach;
  clinicName: string;
  doctorName: string | null;
  question: string;
  appointment: CompactAppointment | null;
}

type Stage =
  | 'IDENTITY'
  | 'CHECK'
  | 'ASK_UNCLEAR'
  | 'REMINDER_CHECK'
  | 'FOLLOW_UP'
  | 'FOLLOW_UP_EXTRA'
  | 'DONE';

export interface ScriptReply {
  text: string;
  endCall?: boolean;
}


export class OutreachScript {
  private stage: Stage = 'IDENTITY';
  private index = 0;
  private identityTries = 0;
  private repeats = 0;
  private askedAgain = false;
  private questionIndex = 0;
  private answers: Array<{ question: string; answer: string }> = [];
  private flagged = false;
  private lastDelivery = '';

  private constructor(
    private readonly items: ScriptItem[],
    private readonly patientFirstName: string
  ) {}

  // Everything waiting is delivered in the one phone call, starting with the message it was placed for.
  static async load(params: {
    patientId: string;
    outreachId: string | null;
    patientFirstName: string;
  }): Promise<OutreachScript | null> {
    const waiting = (filter: Record<string, unknown>, limit: number) =>
      Outreach.find({ ...filter, patientId: params.patientId, status: 'DUE' })
        .sort({ scheduledFor: 1 })
        .limit(limit)
        .populate('clinicId', 'name')
        .populate('doctorId', 'name');
    const docs = params.outreachId ? await waiting({ _id: params.outreachId }, 1) : [];
    const others = params.outreachId ? { _id: { $ne: params.outreachId } } : {};
    docs.push(...(await waiting(others, MAX_ITEMS_PER_CALL - docs.length)));
    if (docs.length === 0) return null;

    const items: ScriptItem[] = [];
    for (const outreach of docs) {
      let question = '';
      if (outreach.kind === 'DOCTOR_REPLY' && outreach.sourceEscalationId) {
        const source = await Escalation.findById(outreach.sourceEscalationId)
          .select('patientQuestion')
          .lean();
        question = source?.patientQuestion ?? '';
      }
      let appointment: CompactAppointment | null = null;
      if (outreach.appointmentId) {
        const appt = await Appointment.findById(outreach.appointmentId)
          .populate('clinicId', 'name')
          .populate('doctorId', 'name')
          .populate('serviceId', 'name preparationInstructions')
          .lean();
        if (appt) {
          appointment = {
            id: appt._id.toString(),
            clinicId: (appt.clinicId as any)._id.toString(),
            clinicName: (appt.clinicId as any).name,
            doctorId: (appt.doctorId as any)._id.toString(),
            doctorName: (appt.doctorId as any).name,
            serviceId: (appt.serviceId as any)._id.toString(),
            serviceName: (appt.serviceId as any).name,
            appointmentDate: appt.appointmentDate.toISOString(),
            durationMinutes: appt.durationMinutes,
            timezone: appt.timezone,
            status: appt.status,
            confirmationStatus: appt.confirmationStatus,
            preparationInstructions:
              appt.preparationInstructions || (appt.serviceId as any).preparationInstructions || '',
          };
        }
      }
      items.push({
        outreach: outreach as unknown as IOutreach,
        clinicName: (outreach.clinicId as any)?.name ?? 'your clinic',
        doctorName: (outreach.doctorId as any)?.name ?? null,
        question,
        appointment,
      });
    }
    return new OutreachScript(items, params.patientFirstName);
  }

  get active(): boolean {
    return this.stage !== 'DONE';
  }

  get clinicId(): string {
    const clinic = this.items[0].outreach.clinicId as any;
    return (clinic?._id ?? clinic).toString();
  }

  get outreachId(): string {
    return this.items[0].outreach._id.toString();
  }

  private get item(): ScriptItem {
    return this.items[this.index];
  }

  // The clinic was named when the call opened, so a doctor's message is announced by name alone.
  private sender(item: ScriptItem, lang: ReplyLanguage): string {
    return item.doctorName ?? say.theClinic(lang);
  }

  async opening(lang: ReplyLanguage, ctx: AgentContext): Promise<string> {
    await this.recordAttempt(this.item, 'ANSWERED', ctx);
    return say.outboundIdentity({ clinic: this.item.clinicName, name: this.patientFirstName }, lang);
  }

  async handle(text: string, lang: ReplyLanguage, ctx: AgentContext): Promise<ScriptReply> {
    switch (this.stage) {
      case 'IDENTITY':
        return this.handleIdentity(text, lang, ctx);
      case 'CHECK':
        return this.handleComprehension(text, lang, ctx);
      case 'ASK_UNCLEAR':
        if (matchComprehension(text) === 'UNDERSTOOD' || saysNothingMore(text)) {
          return this.acknowledge(lang, ctx, 'Had no question after all');
        }
        return this.sendForClarification(text, lang, ctx);
      case 'REMINDER_CHECK':
        return this.handleReminder(text, lang, ctx);
      case 'FOLLOW_UP':
        return this.handleFollowUpAnswer(text, lang);
      case 'FOLLOW_UP_EXTRA':
        if (!saysNothingMore(text) && matchYesNo(text) !== 'NO') {
          this.answers.push({ question: 'Anything else for the doctor', answer: text.slice(0, 600) });
        }
        return this.finishFollowUp(lang, ctx);
      default:
        return this.goodbye(lang);
    }
  }

  // The safety guardrail answered this turn instead. Keep what was said and carry on afterwards.
  noteUrgent(text: string): void {
    this.flagged = true;
    if (this.stage === 'FOLLOW_UP') {
      const question = this.item.outreach.questions[this.questionIndex] ?? 'Follow-up';
      this.answers.push({ question, answer: text.slice(0, 600) });
    }
  }

  // The call ended. A message that was never fully delivered rings again later.
  async abandon(sessionId: string): Promise<void> {
    if (this.stage === 'DONE') return;
    const item = this.item;
    if (this.stage === 'FOLLOW_UP' || this.stage === 'FOLLOW_UP_EXTRA') {
      if (this.answers.length > 0) return; // partial answers are saved by the caller via salvage()
    }
    await Outreach.updateOne(
      { _id: item.outreach._id, status: 'DUE' },
      { $push: { attempts: { at: new Date(), outcome: 'DISCONNECTED', voiceSessionId: sessionId } } }
    );
  }

  // Answers already given in a follow-up are worth keeping even if the line dropped.
  async salvage(ctx: AgentContext): Promise<void> {
    if ((this.stage === 'FOLLOW_UP' || this.stage === 'FOLLOW_UP_EXTRA') && this.answers.length > 0) {
      await this.finishFollowUp(ctx.state.language, ctx);
    }
  }

  private async handleIdentity(
    text: string,
    lang: ReplyLanguage,
    ctx: AgentContext
  ): Promise<ScriptReply> {
    const saidName = text.toLowerCase().includes(this.patientFirstName.toLowerCase());
    const answer = leansYesNo(text);
    const yes = answer === 'YES' || (saidName && answer !== 'NO');

    if (yes) return { text: await this.deliver(lang, ctx) };
    if (answer === 'NO' || this.identityTries >= 1) {
      // Never read a patient's message to someone who has not confirmed who they are.
      await this.recordAttempt(this.item, 'WRONG_PERSON', ctx);
      this.stage = 'DONE';
      return { text: say.wrongPerson(lang), endCall: true };
    }
    this.identityTries += 1;
    return {
      text: say.identityRetry({ clinic: this.item.clinicName, name: this.patientFirstName }, lang),
    };
  }

  private async deliver(lang: ReplyLanguage, ctx: AgentContext): Promise<string> {
    const item = this.item;
    const { outreach } = item;
    this.repeats = 0;
    this.askedAgain = false;
    ctx.state.workflowStep = 'DELIVERING_MESSAGE';
    ctx.emit({ type: 'agent', agent: 'FOLLOW_UP' });
    await Outreach.updateOne({ _id: outreach._id }, { $set: { deliveredAt: new Date() } });

    let body: string;
    if (outreach.kind === 'FOLLOW_UP') {
      this.stage = 'FOLLOW_UP';
      this.questionIndex = 0;
      this.answers = [];
      body = `${say.followUpIntro({ from: this.sender(item, lang), count: outreach.questions.length }, lang)} ${outreach.questions[0]}`;
      this.lastDelivery = outreach.questions[0];
    } else if (outreach.kind === 'APPOINTMENT_REMINDER' && item.appointment) {
      this.stage = 'REMINDER_CHECK';
      const a = item.appointment;
      ctx.state.selectedAppointment = a;
      body = say.reminder(
        {
          service: a.serviceName,
          doctor: a.doctorName,
          clinic: a.clinicName,
          when: sayWhen(a.appointmentDate, a.timezone, lang),
          prep: a.preparationInstructions,
        },
        lang
      );
      this.lastDelivery = body;
    } else {
      this.stage = 'CHECK';
      const message = outreach.message.replace(/\s+/g, ' ').trim();
      const read =
        outreach.kind === 'DOCTOR_REPLY'
          ? say.doctorReply({ from: this.sender(item, lang), question: item.question, message }, lang)
          : say.instruction({ from: this.sender(item, lang), message }, lang);
      this.lastDelivery = read;
      body = `${read} ${say.comprehensionCheck(lang)}`;
    }
    ctx.emit({
      type: 'step',
      agent: 'FOLLOW_UP',
      tool: 'deliver_clinic_message',
      ok: true,
      label:
        outreach.kind === 'FOLLOW_UP'
          ? `Started the check-in from ${item.clinicName}`
          : `Read the clinic's message exactly as written`,
    });
    return body;
  }

  private async handleComprehension(
    text: string,
    lang: ReplyLanguage,
    ctx: AgentContext
  ): Promise<ScriptReply> {
    const result = matchComprehension(text);
    if (result === 'UNDERSTOOD') return this.acknowledge(lang, ctx, 'Said they understood');
    if (result === 'REPEAT' && this.repeats < MAX_REPEATS) {
      this.repeats += 1;
      return {
        text: `${say.repeating(lang)} ${this.lastDelivery} ${say.comprehensionCheck(lang)}`,
      };
    }
    if (result === 'UNCLEAR' || result === 'REPEAT') {
      this.stage = 'ASK_UNCLEAR';
      return { text: say.askWhatIsUnclear(lang) };
    }
    if (isTooBriefToJudge(text) && !this.askedAgain) {
      this.askedAgain = true;
      return { text: say.comprehensionRecheck(lang) };
    }
    return this.sendForClarification(text, lang, ctx);
  }

  private async acknowledge(
    lang: ReplyLanguage,
    ctx: AgentContext,
    patientResponse: string
  ): Promise<ScriptReply> {
    const item = this.item;
    await this.close(item, ctx, {
      status: 'ACKNOWLEDGED',
      comprehension: 'UNDERSTOOD',
      patientResponse,
    });
    ctx.emit({
      type: 'outcome',
      outcome: 'MESSAGE_DELIVERED',
      refId: item.outreach._id.toString(),
      label: `Delivered and understood: ${item.outreach.message.slice(0, 120)}`,
    });
    return this.next(say.acknowledged(lang), lang, ctx);
  }

  private async sendForClarification(
    text: string,
    lang: ReplyLanguage,
    ctx: AgentContext
  ): Promise<ScriptReply> {
    const item = this.item;
    const { outreach } = item;
    const escalation = await logEscalation(ctx, {
      reasonCategory:
        outreach.category === 'MEDICATION' || outreach.kind === 'DOCTOR_REPLY'
          ? 'CLINICAL_QUESTION'
          : 'MISSING_INFO',
      urgency: 'MEDIUM',
      summary: 'Patient had a question about a message CareLoop delivered for the clinic.',
      patientQuestion: text,
      sourceOutreachId: outreach._id.toString(),
      clinicId: this.clinicIdOf(item),
    });
    await this.close(item, ctx, {
      status: 'NEEDS_CLARIFICATION',
      comprehension: 'CONFUSED',
      patientResponse: text.slice(0, 800),
      resultEscalationId: escalation.id,
    });
    ctx.emit({
      type: 'outcome',
      outcome: 'MESSAGE_NEEDS_CLARIFICATION',
      refId: outreach._id.toString(),
      label: `Patient asked about the message: ${text.slice(0, 140)}`,
    });
    return this.next(say.clarificationSent(lang), lang, ctx);
  }

  private async handleReminder(
    text: string,
    lang: ReplyLanguage,
    ctx: AgentContext
  ): Promise<ScriptReply> {
    const item = this.item;
    if (matchComprehension(text) === 'REPEAT' && this.repeats < MAX_REPEATS) {
      this.repeats += 1;
      return { text: `${say.repeating(lang)} ${this.lastDelivery}` };
    }
    const answer = leansYesNo(text);
    if (answer === 'YES' || matchComprehension(text) === 'UNDERSTOOD') {
      await this.close(item, ctx, {
        status: 'ACKNOWLEDGED',
        comprehension: 'UNDERSTOOD',
        patientResponse: 'Said they will attend',
      });
      return this.next(say.reminderYes(lang), lang, ctx);
    }
    if (answer === 'NONE' && isTooBriefToJudge(text) && !this.askedAgain) {
      this.askedAgain = true;
      return { text: say.reminderRecheck(lang) };
    }
    // "I cannot come", "Can I come at five instead?": the clinic sorts it out. This call never changes
    // an appointment itself.
    const escalation = await logEscalation(ctx, {
      reasonCategory: 'BOOKING_ISSUE',
      urgency: 'MEDIUM',
      summary: 'Patient may not be able to keep the appointment CareLoop reminded them about.',
      patientQuestion: text,
      sourceOutreachId: item.outreach._id.toString(),
      clinicId: this.clinicIdOf(item),
    });
    await this.close(item, ctx, {
      status: 'NEEDS_CLARIFICATION',
      comprehension: 'UNDERSTOOD',
      patientResponse: text.slice(0, 800),
      resultEscalationId: escalation.id,
    });
    return this.next(say.reminderPassedOn(lang), lang, ctx);
  }

  private handleFollowUpAnswer(text: string, lang: ReplyLanguage): ScriptReply {
    const { questions } = this.item.outreach;
    if (matchComprehension(text) === 'REPEAT' && this.repeats < MAX_REPEATS) {
      this.repeats += 1;
      return { text: `${say.repeating(lang)} ${questions[this.questionIndex]}` };
    }
    this.repeats = 0;
    this.askedAgain = false;
    this.answers.push({ question: questions[this.questionIndex], answer: text.slice(0, 600) });
    this.questionIndex += 1;
    if (this.questionIndex < questions.length) {
      return { text: questions[this.questionIndex] };
    }
    this.stage = 'FOLLOW_UP_EXTRA';
    return { text: say.followUpAnythingElse(lang) };
  }

  private async finishFollowUp(lang: ReplyLanguage, ctx: AgentContext): Promise<ScriptReply> {
    const item = this.item;
    const update = await saveHealthUpdate(ctx, {
      source: 'FOLLOW_UP_CALL',
      summary: this.answers.map((a) => a.answer).join(' ').slice(0, 800) || 'No answers recorded.',
      answers: this.answers,
      flagged: this.flagged,
      outreachId: item.outreach._id.toString(),
      clinicId: this.clinicIdOf(item),
    });
    await this.close(item, ctx, {
      status: 'COMPLETED',
      comprehension: 'NOT_CHECKED',
      patientResponse: `${this.answers.length} answer(s) recorded`,
      healthUpdateId: update.id,
    });
    return this.next(say.followUpDone(lang), lang, ctx);
  }

  // Moves on to the next waiting message, or ends the call: there is nothing else to do on it.
  private async next(said: string, lang: ReplyLanguage, ctx: AgentContext): Promise<ScriptReply> {
    this.index += 1;
    if (this.index >= this.items.length) {
      this.stage = 'DONE';
      ctx.state.workflowStep = 'IDLE';
      const goodbye = this.goodbye(lang);
      return { ...goodbye, text: `${said} ${goodbye.text}` };
    }
    await this.recordAttempt(this.item, 'ANSWERED', ctx);
    return { text: `${said} ${say.oneMoreMessage(lang)} ${await this.deliver(lang, ctx)}` };
  }

  private goodbye(lang: ReplyLanguage): ScriptReply {
    return { text: say.goodbye(this.patientFirstName, lang), endCall: true };
  }

  private clinicIdOf(item: ScriptItem): string {
    const clinic = item.outreach.clinicId as any;
    return (clinic?._id ?? clinic).toString();
  }

  private async recordAttempt(
    item: ScriptItem,
    outcome: OutreachAttemptOutcome,
    ctx: AgentContext
  ): Promise<void> {
    await Outreach.updateOne(
      { _id: item.outreach._id },
      { $push: { attempts: { at: new Date(), outcome, voiceSessionId: ctx.sessionId } } }
    );
  }

  private async close(
    item: ScriptItem,
    ctx: AgentContext,
    update: {
      status: 'ACKNOWLEDGED' | 'COMPLETED' | 'NEEDS_CLARIFICATION';
      comprehension: 'UNDERSTOOD' | 'CONFUSED' | 'NOT_CHECKED';
      patientResponse: string;
      resultEscalationId?: string;
      healthUpdateId?: string;
    }
  ): Promise<void> {
    await Outreach.updateOne({ _id: item.outreach._id }, { $set: update });
    await recordAuditLog({
      actorUserId: ctx.identity.userId,
      actorRole: 'PATIENT',
      action: 'OUTREACH_DELIVERED',
      resourceType: 'OUTREACH',
      resourceId: item.outreach._id.toString(),
      ipAddress: ctx.meta.ipAddress,
      userAgent: ctx.meta.userAgent,
      metadata: { kind: item.outreach.kind, status: update.status, comprehension: update.comprehension },
    });
  }
}
