# CareLoop

**Voice-First Agentic Healthcare Coordination System** — Phase 1 Foundation.

CareLoop enables patients to coordinate care through real-time voice conversations and enables clinics to run outbound AI phone calls for reminders, follow-ups, and scheduling updates. All patient-facing AI interaction is voice-based (no text chatbot).

## Project Structure

```text
├── frontend/          # Single React + TypeScript + Vite + Tailwind app (/patient, /clinic, /admin)
├── backend/
│   ├── api/           # Node.js + Express + TypeScript + Mongoose REST API
│   └── worker/        # Node.js + TypeScript background worker foundation
├── docs/
│   └── DEPLOYMENT.md  # Vercel + Render + MongoDB Atlas deployment guide
├── .gitignore
└── README.md
```

Note: `backend/api/src/integrations/` and `backend/shared/` are intentionally omitted in Phase 1 to avoid empty placeholder directories. Each service builds and deploys independently.

## Phase 1 Status

Implemented:
- Unified React frontend with separate layouts and protected route groups for `/patient`, `/clinic`, and `/admin`
- Axios API client with `VITE_API_URL`, credentialed cookie handling, and single-flight token refresh
- Modular Express + TypeScript API with Zod env validation, Mongoose connection, Helmet, CORS, rate limiting, centralized error handling, audit logging, and graceful shutdown
- Health check endpoint: `GET /api/v1/health`
- Mongoose models with indexes and validation: `User`, `Patient`, `Clinic`, `Doctor`, `Service`, `Appointment`, `Consent`, `RefreshToken`, `AuditLog`
- Appointment confirmation invariant preventing `PROVIDER_CONFIRMED` / `CONFIRMED` without an `externalProviderBookingId`
- Authentication with bcrypt hashing, JWT access tokens, rotating & revocable `httpOnly` refresh cookies with reuse detection
- RBAC and resource-level isolation (patient self-access, clinic-staff clinic scope, admin-only routes)
- Background worker entry point with env validation, MongoDB connection, logging, and graceful shutdown

Deferred to later phases:
- Deepgram STT/TTS, Groq reasoning, Twilio Programmable Voice, WebSocket voice gateway
- Reminder/follow-up scheduling, Redis/BullMQ
- OTP verification provider integration
- Full patient, clinic, and admin dashboard workflows

## Local Development

### Prerequisites
- Node.js 20+
- Running MongoDB instance (local or MongoDB Atlas)

### 1. Environment files
Copy each `.env.example` to `.env` and fill in real values:
- `backend/api/.env.example` → `backend/api/.env`
- `backend/worker/.env.example` → `backend/worker/.env`
- `frontend/.env.example` → `frontend/.env`

Generate separate secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

### 2. Run Backend API
```bash
cd backend/api
npm install
npm run dev
```

### 3. Run Background Worker (optional in Phase 1)
```bash
cd backend/worker
npm install
npm run dev
```

### 4. Run Frontend
```bash
cd frontend
npm install
npm run dev
```

Frontend runs at `http://localhost:5173`, API at `http://localhost:4000/api/v1`.

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for Vercel, Render, and MongoDB Atlas configuration.
