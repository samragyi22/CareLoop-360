// Checks the phone-call path without ringing anyone. It starts a private copy of the voice
// gateway, then plays the part of the phone network: it connects the way Twilio does, speaks a
// patient's lines as 8 kHz phone audio, and listens to what CareLoop says back.
//   npm run check:phone
// Makes no model requests and places no real call. It cleans up the records it creates.
import http from 'http';
import type { AddressInfo } from 'net';
import mongoose from 'mongoose';
import WebSocket from 'ws';
import { connectDatabase, disconnectDatabase } from '../config/db';
import { env } from '../config/env';
import { Interaction, Outreach, Patient, User } from '../models';
import { PHONE_WS_PATH } from '../voice/telephony';
import { issueVoiceTicket } from '../voice/tickets';
import { attachVoiceGateway, closeVoiceGateway } from '../voice/voiceGateway';

const MESSAGE = 'Please come to the clinic on Friday morning for your review, and bring your reports.';
const LINES = ['Yes, this is Imran.', 'Yes, I understood.', 'No, thank you.'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function phoneAudio(text: string): Promise<Buffer> {
  const res = await fetch(
    'https://api.deepgram.com/v1/speak?model=aura-2-thalia-en&encoding=mulaw&sample_rate=8000&container=none',
    {
      method: 'POST',
      headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    }
  );
  if (!res.ok) throw new Error(`Could not make test speech (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

async function hear(mulaw: Buffer): Promise<string> {
  const res = await fetch(
    'https://api.deepgram.com/v1/listen?model=nova-3&language=multi&encoding=mulaw&sample_rate=8000&smart_format=true',
    { method: 'POST', headers: { Authorization: `Token ${env.DEEPGRAM_API_KEY}`, 'Content-Type': 'audio/mulaw' }, body: mulaw }
  );
  const json = (await res.json()) as any;
  return json?.results?.channels?.[0]?.alternatives?.[0]?.transcript ?? '';
}

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function main(): Promise<void> {
  if (!env.phone.ready) throw new Error('Phone calls are not configured in .env');
  await connectDatabase();
  const user = await User.findOne({ email: 'imran@careloop.demo' }).lean();
  const patient = user && (await Patient.findOne({ userId: user._id }).lean());
  const staff = await User.findOne({ email: 'frontdesk.sanjeevani@careloop.demo' }).lean();
  if (!user || !patient || !staff?.clinicId) throw new Error('Demo data is missing: run npm run seed');

  const now = new Date();
  const outreach = await Outreach.create({
    patientId: patient._id,
    clinicId: staff.clinicId,
    kind: 'INSTRUCTION',
    category: 'CLINIC_VISIT',
    message: MESSAGE,
    scheduledFor: now,
    expiresAt: new Date(now.getTime() + 3_600_000),
    status: 'DUE',
    // Already "rung", so the real dialler leaves this test record alone.
    phoneAttempts: 99,
    lastPhoneAttemptAt: now,
  });

  const server = http.createServer();
  attachVoiceGateway(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;

  const { ticket } = issueVoiceTicket(
    {
      userId: user._id.toString(),
      patientId: patient._id.toString(),
      name: user.name,
      preferredLanguage: 'en',
      timezone: patient.timezone,
      outreachId: outreach._id.toString(),
      channel: 'PHONE',
    },
    120_000
  );
  const clips = await Promise.all(LINES.map(phoneAudio));

  const ws = new WebSocket(`ws://127.0.0.1:${port}${PHONE_WS_PATH}`);
  const heard: Buffer[][] = [[]];
  let lastMediaAt = 0;
  let turnStartedAt = 0;
  let turnBytes = 0;
  let clears = 0;
  let closed = false;
  let speaking = false;

  ws.on('message', (data) => {
    const msg = JSON.parse(data.toString());
    if (msg.event === 'media') {
      const audio = Buffer.from(msg.media.payload, 'base64');
      if (turnBytes === 0) turnStartedAt = Date.now();
      turnBytes += audio.length;
      lastMediaAt = Date.now();
      heard[heard.length - 1].push(audio);
    } else if (msg.event === 'clear') {
      clears += 1;
    }
  });
  ws.on('close', () => (closed = true));
  await new Promise<void>((resolve, reject) => {
    ws.once('open', () => resolve());
    ws.once('error', reject);
  });

  const send = (message: Record<string, unknown>) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(message));
  send({ event: 'connected', protocol: 'Call', version: '1.0.0' });
  send({ event: 'start', start: { streamSid: 'MZcheck', callSid: 'CAcheck', customParameters: { token: ticket } } });

  // A phone line is never silent: it carries 20ms frames the whole time.
  const silence = Buffer.alloc(160, 0xff).toString('base64');
  const line = setInterval(() => {
    if (!speaking) send({ event: 'media', media: { payload: silence } });
  }, 20);

  // CareLoop has finished a reply once its audio has had time to play out.
  const replyPlayed = async (): Promise<boolean> => {
    const deadline = Date.now() + 25_000;
    while (Date.now() < deadline && !closed) {
      const playedBy = turnStartedAt + (turnBytes / 8000) * 1000 + 600;
      if (turnBytes > 0 && Date.now() > playedBy && Date.now() - lastMediaAt > 900) return true;
      await sleep(100);
    }
    return turnBytes > 0;
  };

  for (const clip of clips) {
    if (!(await replyPlayed()) || closed) break;
    heard.push([]);
    turnBytes = 0;
    speaking = true;
    for (let i = 0; i < clip.length; i += 160) {
      send({ event: 'media', media: { payload: clip.subarray(i, i + 160).toString('base64') } });
      await sleep(20);
    }
    speaking = false;
  }
  await replyPlayed();
  const hungUp = await (async () => {
    for (let i = 0; i < 80 && !closed; i++) await sleep(100);
    return closed;
  })();
  clearInterval(line);
  if (!closed) ws.close();
  await sleep(1500);

  const replies = heard.map((parts) => Buffer.concat(parts)).filter((b) => b.length > 0);
  check('CareLoop spoke over the phone line', replies.length >= 3, `${replies.length} replies, ${replies.map((r) => `${(r.length / 8000).toFixed(1)}s`).join(', ')}`);
  const first = replies[0] ? await hear(replies[0]) : '';
  // The transcriber may write the name in Hindi script, so the question itself is what is checked.
  check('its phone audio is intelligible, and it checks who answered first', /am i speaking with/i.test(first) && !/friday/i.test(first), `heard: "${first}"`);
  const second = replies[1] ? await hear(replies[1]) : '';
  check('it reads the clinic message word for word', /friday morning/i.test(second) && /reports/i.test(second), `heard: "${second}"`);
  check('it was not cut off by its own audio', clears === 0, `${clears} interruptions`);
  check('it ended the call itself after the goodbye', hungUp);

  const after = await Outreach.findById(outreach._id).lean();
  check('the message is recorded as heard and understood', after?.status === 'ACKNOWLEDGED' && after.comprehension === 'UNDERSTOOD', `${after?.status}/${after?.comprehension}`);
  const record = await Interaction.findOne({ outreachId: outreach._id }).lean();
  check('the call is on the record as a phone call', record?.channel === 'PHONE' && record.direction === 'OUTBOUND', `${record?.channel} ${record?.direction}, ${record?.turnCount} turns`);
  for (const turn of record?.transcript ?? []) console.log(`   ${turn.role === 'careloop' ? 'CareLoop' : 'Patient '}: ${turn.text}`);

  await Outreach.deleteOne({ _id: outreach._id });
  if (record) await Interaction.deleteOne({ _id: record._id });
  await closeVoiceGateway();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  console.log(`\n${failures === 0 ? 'PHONE PATH WORKS' : `${failures} CHECK(S) FAILED`}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
    await mongoose.disconnect().catch(() => undefined);
  });
