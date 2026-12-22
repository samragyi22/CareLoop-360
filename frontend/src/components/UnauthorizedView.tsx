import { ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { getHomePathForRole, useAuth } from '../context/AuthContext';

export function UnauthorizedView() {
  const { user } = useAuth();
  const homePath = user ? getHomePathForRole(user.role) : '/';

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-50 text-red-600">
          <ShieldAlert className="h-6 w-6" />
        </div>
        <h1 className="mt-4 text-xl font-semibold text-slate-900">Access denied</h1>
        <p className="mt-2 text-sm text-slate-600">
          Your account role does not have permission to open this dashboard area.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            to={homePath}
            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800"
          >
            Go to my dashboard
          </Link>
          <Link
            to="/"
            className="rounded-lg border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
          >
            Home
          </Link>
        </div>
      </div>
    </div>
  );
}
