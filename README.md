# CareLoop

Voice-first care coordination for clinics. A patient talks to CareLoop in Hindi, English or
Hinglish; CareLoop books and moves appointments, writes down how they are feeling, passes medical
questions to a clinician, reads the clinician's reply or instructions back word for word, and
follows up. Every medical decision stays with the doctor.

## What works

**Patient line (browser voice)**
- Live two-way voice: Deepgram speech-to-text and text-to-speech, with interruption (barge-in),
  live captions, and a worksheet showing each thing CareLoop looks up or saves.
- Book, move and cancel appointments by voice. Details are read back and nothing is saved without a
  spoken yes. After saving, CareLoop re-reads the record from the database before saying it is done.
- "Next available" and alternative times when the requested one is taken.
- Health updates in the patient's own words, added to their chart for the clinic.
- Medical questions are never answered: they go to the clinic's response queue.
- Emergency and urgent wording is caught by fixed rules (not the model), answered with emergency
  guidance, and raised to the clinic.

**Calls placed for the clinic**
- A clinician writes an instruction; CareLoop rings the patient, checks who has answered, reads the
  text exactly, and asks whether it was understood. A question or confusion goes back to the queue.
- Check-in calls with the clinician's own questions; answers land on the patient's timeline.
- Automatic reminder calls the day before a confirmed appointment.
- Calls are only placed for purposes the patient has agreed to. Unanswered calls are marked missed.
- **Real phone calls (optional, Twilio).** With the Twilio lines set in `.env`, a waiting clinic call
  also rings the patient's phone and runs the same conversation over the phone line. Only numbers
  listed in `CALL_ALLOWED_NUMBERS` are ever dialled, between 8 am and 9 pm, at most twice per
  message. One call reads out up to three waiting messages.

**Clinic desk** — today's sheet, the response queue (reply and have it read out), calls and
follow-ups, appointment register, patient chart with a full timeline, staff to-do list, doctors,
services, consulting hours, and figures (calls, completion, escalation rate, time to reply).

**Admin office** — clinics and verification, people, all escalations, audit log, platform figures.

**Safety and privacy** — role-based access, clinic and patient isolation, consent per purpose,
patient-authorised caregivers, audit logging, rotating refresh tokens. Call transcripts are stored
only if the patient has agreed; otherwise only a structured summary is kept.

## What is not built

- **Patients phoning in.** CareLoop can ring a patient, but there is no number for patients to dial.
  Inbound calls still start from the browser.
- **EHR / HMS integration** (HL7/FHIR). Scheduling lives in CareLoop's own database.
- **SMS and OTP.** Identity is the signed-in account, plus a spoken name check on clinic calls.
- **Caregiver accounts.** Caregivers are consented contact records the clinic can see; they cannot
  sign in.

## Run it locally

You need Node.js 20+ and MongoDB (local or Atlas).

```bash
# 1. API
cd backend/api
cp .env.example .env        # then fill in MONGODB_URI, two JWT secrets, DEEPGRAM_API_KEY, GROQ_API_KEY
npm install
npm run seed                # demo clinics, doctors, schedules and three logins
npm run dev                 # http://localhost:4000/api/v1

# 2. Frontend
cd frontend
cp .env.example .env
npm install
npm run dev                 # http://localhost:5173
```

For phone calls, also set `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`,
`CALL_ALLOWED_NUMBERS` and `PUBLIC_BASE_URL` (an https address that reaches this machine, such as an
ngrok tunnel to port 5173; the frontend dev server forwards `/api` to the API). In development,
saving a backend file restarts the API and drops any call in progress.

The API reads `backend/api/.env` (not `backend/.env`). Generate JWT secrets with
`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.

### Demo logins (created by `npm run seed`)

| Desk | Email | Password |
| --- | --- | --- |
| Patient (Asha Verma) | `asha@careloop.demo` | `CareLoop@2026` |
| Clinic staff (Sanjeevani Family Clinic) | `frontdesk.sanjeevani@careloop.demo` | `CareLoop@2026` |
| Admin | `admin@careloop.demo` | `CareLoop@2026` |

In development the sign-in page has one-click buttons for these. `npm run seed -- --reset` rebuilds
the demo data; it only ever touches records owned by `@careloop.demo` accounts. For a real
deployment create the first admin with `npm run create-admin` instead.

### A five-minute tour

1. Sign in as the patient. CareLoop is already "calling" with Dr. Mehta's check-in: answer it.
2. Press **Call CareLoop** and say "Mujhe kal shaam Dr. Mehta se milna hai", then pick a time and
   say yes. Try "Kya main dawai khali pet le sakti hoon?" as well.
3. Sign in as clinic staff. The booking is on the register, the check-in answers are on Asha's
   chart, and her question is in the response queue. Write a reply and send it.
4. Back as the patient, call again: CareLoop reads the doctor's reply and checks it was understood.

## The language model budget

A free Groq key allows roughly **100 requests a day per model** and 8,000 tokens a minute. CareLoop
is built around that:

- Routing, confirmations, greetings, clinic-call scripts, safety checks and most replies use fixed
  rules and templates. They cost no model request.
- When the model is needed it is asked one thing: which tool fits what the patient said. A typical
  booking is one request.
- Three models are tried in turn (`GROQ_MODEL`, `GROQ_FAST_MODEL`, `GROQ_FALLBACK_MODELS`), each with
  its own allowance. When all are spent, CareLoop says so aloud and everything rule-based still works.

## Scripts (in `backend/api`)

| Command | What it does |
| --- | --- |
| `npm run dev` | API with reload, voice gateway, and the reminder/follow-up scheduler |
| `npm run seed` / `npm run seed -- --reset` | Create / rebuild demo data |
| `npm run check:brain` | Runs whole conversations through the voice brain against the demo data and checks what was said and saved. Makes no model requests. Run `seed -- --reset` afterwards. |
| `npm run check:phone` | Plays the part of the phone network against a private copy of the gateway and checks a whole call over phone audio. Places no real call. |
| `npm run create-admin` | Create an admin account interactively |
| `npm run typecheck` / `npm run build` | Type-check / compile |

## Layout

```text
backend/api/src
  agents/      supervisor (orchestrator), router, tools, reply templates, clinic-call script, safety rules
  voice/       WebSocket gateway, call session, Deepgram speech in and out
  services/    appointments, clinic, admin, care (queue, calls, chart, tasks, figures)
  jobs/        scheduler: due calls, missed calls, appointment reminders
  models/      Mongoose models
backend/worker  idle process reserved for a telephony queue
frontend/src
  voice/       the call hook, live call sheet, incoming-call card
  patient/ clinic/ admin/   one folder per desk
  components/  shared parts; index.css holds the design tokens
```
