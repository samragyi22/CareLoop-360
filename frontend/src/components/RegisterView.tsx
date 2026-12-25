import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { getApiErrorMessage } from '../services/api';
import { getBrowserTimeZone } from '../utils/timezone';
import { AuthFrame } from './AuthFrame';
import { ErrorBanner } from './ErrorBanner';
import { Button, Field, Input } from './ui';

const LANGUAGES = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'हिन्दी' },
  { value: 'hi-en', label: 'Hinglish' },
];

export function RegisterView() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [language, setLanguage] = useState('en');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await register({
        name,
        email,
        phone: phone.trim() ? phone.trim() : undefined,
        password,
        preferredLanguage: language,
        timezone: getBrowserTimeZone(),
      });
      navigate('/patient', { replace: true });
    } catch (err) {
      setError(getApiErrorMessage(err, 'We could not create your account.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthFrame
      eyebrow="New patient"
      title="Create your account."
      lede="It takes a minute. Clinic staff accounts are set up by the clinic, not here."
      footer={
        <>
          Already registered?{' '}
          <Link to="/login" className="link">
            Sign in
          </Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        {error && <ErrorBanner message={error} />}
        <Field label="Full name">
          <Input required minLength={2} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email address">
            <Input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </Field>
          <Field label="Phone (optional)">
            <Input type="tel" autoComplete="tel" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
        </div>
        <Field label="Password" hint="At least 8 characters, with a letter and a number.">
          <Input
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <fieldset>
          <legend className="label mb-1.5">CareLoop should speak to me in</legend>
          <div className="grid grid-cols-3 gap-2">
            {LANGUAGES.map((option) => (
              <label
                key={option.value}
                className={`cursor-pointer rounded-control border-[1.5px] px-3 py-2.5 text-center font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${
                  language === option.value
                    ? 'border-brand bg-brand-wash text-brand-deep'
                    : 'border-rule-2 bg-sheet text-ink-2 hover:border-ink-3'
                }`}
              >
                <input
                  type="radio"
                  name="language"
                  value={option.value}
                  checked={language === option.value}
                  onChange={() => setLanguage(option.value)}
                  className="sr-only"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
        <Button type="submit" variant="primary" loading={submitting} className="w-full">
          Create account
        </Button>
      </form>
    </AuthFrame>
  );
}
