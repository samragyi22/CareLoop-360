import type { UserRole } from '../models/User';

export interface AuthenticatedUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  clinicId: string | null;
  patientId: string | null;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}

export {};
