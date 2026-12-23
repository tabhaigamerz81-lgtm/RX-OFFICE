import { Link } from 'react-router';
import { Badge } from '@/components/ui';
import { useAuthStore } from '@/features/auth/authStore';
import { MODULES, modulePath } from './modules';

export function DashboardPage() {
  const user = useAuthStore((state) => state.user);
  const firstName = (user?.displayName || '').split(' ')[0];
  return (
    <div className="mx-auto max-w-5xl">
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">{firstName ? `Welcome back, ${firstName}` : 'Welcome back'}</h1>
        <p className="mt-1 text-sm text-muted">
          Your workspace. Modules marked Planned are scheduled for Phase 2 and do not contain data yet.
        </p>
      </header>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {MODULES.map((module) => (
          <li key={module.id}>
            <Link
              to={modulePath(module)}
              className="flex h-full flex-col gap-3 rounded-xl border border-line bg-surface p-5 transition-colors duration-200 hover:border-accent focus-visible:outline-2 focus-visible:outline-accent motion-reduce:transition-none"
            >
              <div className="flex items-center justify-between gap-2">
                <module.icon aria-hidden="true" size={20} className="text-accent" />
                {module.available ? <Badge tone="accent">Available</Badge> : <Badge tone="warning">Planned – Phase 2</Badge>}
              </div>
              <h2 className="font-semibold">{module.label}</h2>
              <p className="text-sm text-muted">{module.description}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
