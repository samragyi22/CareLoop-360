import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getHomePathForRole, useAuth } from '../context/AuthContext';
import { getApiErrorMessage } from '../services/api';
import { AuthFrame } from './AuthFrame';
import { ErrorBanner } from './ErrorBanner';
import { Button, Field, Input } from './ui';

// Accounts created by `npm run seed` in backend/api. Offered only when running locally.
const DEMO_LOGINS = import.meta.env.DEV
  ? [
      { label: 'Patient', name: 'Asha Verma', email: 'asha@careloop.demo' },
      { label: 'Clinic desk', name: 'Sanjeevani Family Clinic', email: 'frontdesk.sanjeevani@careloop.demo' },
      { label: 'Admin', name: 'Kavya Reddy', email: 'admin@careloop.demo' },
    ]
  : [];
const DEMO_PASSWORD = 'CareLoop@2026';

export function LoginView() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from;

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signIn = async (withEmail: string, withPassword: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const user = await login(withEmail, withPassword);
      // `from` is only valid when it belongs to this account's own desk. A redirect left over from
      // a previous role (for example signing out of the patient line) must not send a clinic or
      // admin user to somebody else's area.
      const home = getHomePathForRole(user.role);
      const destination = from && (from === home || from.startsWith(`${home}/`)) ? from : home;
      navigate(destination, { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, 'Sign in failed.'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void signIn(email, password);
  };

  return (
    <AuthFrame
      eyebrow="Sign in"
      title="Welcome back."
      lede="Patients, clinic staff and administrators all sign in here."
      footer={
        <>
          New patient?{' '}
          <Link to="/register" className="link">
            Create your account
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <ErrorBanner message={error} />}
        <Field label="Email address">
          <Input
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </Field>
        <Field label="Password">
          <Input
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Button type="submit" variant="primary" loading={submitting} className="w-full">
          Sign in
        </Button>
      </form>

      {DEMO_LOGINS.length > 0 && (
        <div className="mt-7">
          <p className="label">Demo accounts on this machine</p>
          <ul className="mt-2 divide-y divide-rule border-y border-rule">
            {DEMO_LOGINS.map((demo) => (
              <li key={demo.email} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="block font-semibold text-ink">{demo.label}</span>
                  <span className="block truncate text-sm text-ink-3">{demo.name}</span>
                </span>
                <Button small disabled={submitting} onClick={() => void signIn(demo.email, DEMO_PASSWORD)}>
                  Sign in as
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </AuthFrame>
  );
}
