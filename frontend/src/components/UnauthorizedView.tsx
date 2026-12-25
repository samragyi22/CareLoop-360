import { Link } from 'react-router-dom';
import { getHomePathForRole, useAuth } from '../context/AuthContext';
import { BrandLogo } from './BrandLogo';

export function UnauthorizedView() {
  const { user } = useAuth();
  const homePath = user ? getHomePathForRole(user.role) : '/';

  return (
    <div className="flex min-h-screen items-center justify-center px-4">
      <div className="sheet sheet-raised w-full max-w-lg p-8 sm:p-10">
        <BrandLogo />
        <p className="label mt-10 text-signal-deep">Not your desk</p>
        <h1 className="display mt-2 text-[2.1rem] text-ink">This area belongs to a different role.</h1>
        <p className="mt-2 text-ink-2">
          You are signed in, but your account does not have permission to open this part of CareLoop.
        </p>
        <div className="mt-6 flex gap-2">
          <Link to={homePath} className="btn btn-primary">
            Back to my page
          </Link>
          <Link to="/" className="btn btn-quiet">
            CareLoop home
          </Link>
        </div>
      </div>
    </div>
  );
}
