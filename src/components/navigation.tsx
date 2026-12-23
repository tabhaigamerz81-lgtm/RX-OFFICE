import { useState } from 'react';
import { LogOut, Menu } from 'lucide-react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { logoutAccount } from '@/features/auth/authService';
import { useAuthStore } from '@/features/auth/authStore';
import { MODULES, modulePath, moduleForPath } from '@/features/dashboard/modules';
import { logError } from '@/lib/logger';
import { Avatar, Button, Dialog } from './ui';

export function Brand() {
  return (
    <div className="flex items-center gap-2.5 font-semibold tracking-tight">
      <span aria-hidden="true" className="grid size-8 place-items-center rounded-lg bg-accent text-sm font-bold text-accent-fg">
        RX
      </span>
      <span>RX OFFICE</span>
    </div>
  );
}

const navItemClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-200 motion-reduce:transition-none focus-visible:outline-2 focus-visible:outline-accent ${
    isActive ? 'bg-accent/10 font-medium text-accent' : 'text-muted hover:bg-canvas hover:text-ink'
  }`;

/** Persistent left sidebar on tablet and desktop (768px and wider). */
export function Sidebar({ className = '' }: { className?: string }) {
  const user = useAuthStore((state) => state.user);
  return (
    <aside className={`w-60 shrink-0 flex-col gap-6 border-r border-line bg-surface p-4 ${className}`}>
      <div className="px-2 pt-1">
        <Brand />
      </div>
      <nav aria-label="Modules" className="flex flex-col gap-1">
        <NavLink to="/" end className={navItemClass}>
          Home
        </NavLink>
        {MODULES.map((module) => (
          <NavLink key={module.id} to={modulePath(module)} className={navItemClass}>
            <module.icon aria-hidden="true" size={18} />
            <span>{module.label}</span>
            {module.available ? null : <span className="sr-only">(planned for Phase 2)</span>}
          </NavLink>
        ))}
      </nav>
      <div className="mt-auto flex items-center gap-3 border-t border-line px-2 pt-4">
        <Avatar name={user?.displayName || user?.email || '?'} size="sm" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{user?.displayName || 'Signed in'}</p>
          <p className="truncate text-xs text-muted">{user?.email}</p>
        </div>
      </div>
      <SignOutButton />
    </aside>
  );
}

function SignOutButton() {
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="ghost"
      className="justify-start"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await logoutAccount();
        } catch (error) {
          logError('Sign-out failed', error);
          setBusy(false);
        }
      }}
    >
      <LogOut aria-hidden="true" size={16} />
      {busy ? 'Signing out…' : 'Sign out'}
    </Button>
  );
}

/** Top bar: current module title on desktop, account avatar linking to Settings. */
export function Topbar() {
  const { pathname } = useLocation();
  const user = useAuthStore((state) => state.user);
  const title = moduleForPath(pathname)?.label ?? 'Home';
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 backdrop-blur md:px-8">
      <div className="md:hidden">
        <Brand />
      </div>
      <p className="hidden text-sm font-medium text-muted md:block">{title}</p>
      <NavLink
        to="/settings"
        className="rounded-full focus-visible:outline-2 focus-visible:outline-accent"
        aria-label={`Account and settings for ${user?.displayName || user?.email || 'your account'}`}
      >
        <Avatar name={user?.displayName || user?.email || '?'} size="sm" />
      </NavLink>
    </header>
  );
}

const PRIMARY_MOBILE = [
  { to: '/', label: 'Home', end: true },
  { to: '/notes', label: 'Notes', end: false },
  { to: '/planner', label: 'Planner', end: false },
  { to: '/calendar', label: 'Calendar', end: false },
];

/** Bottom navigation for mobile and Android (under 768px). "More" opens the rest of the modules. */
export function BottomNav({ className = '' }: { className?: string }) {
  const [moreOpen, setMoreOpen] = useState(false);
  return (
    <>
      <nav
        aria-label="Primary"
        className={`fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] ${className}`}
      >
        {PRIMARY_MOBILE.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 py-2 text-xs transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-accent ${
                isActive ? 'font-semibold text-accent' : 'text-muted'
              }`
            }
          >
            <span>{item.label}</span>
          </NavLink>
        ))}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen(true)}
          className="flex flex-col items-center gap-0.5 py-2 text-xs text-muted focus-visible:outline-2 focus-visible:outline-accent"
        >
          <Menu aria-hidden="true" size={18} />
          <span>More</span>
        </button>
      </nav>
      <MoreMenu open={moreOpen} onClose={() => setMoreOpen(false)} />
    </>
  );
}

function MoreMenu({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate = useNavigate();
  return (
    <Dialog open={open} title="All modules" onClose={onClose}>
      <ul className="grid grid-cols-2 gap-2">
        {MODULES.map((module) => (
          <li key={module.id}>
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate(modulePath(module));
              }}
              className="flex w-full items-center gap-2 rounded-lg border border-line px-3 py-2.5 text-left text-sm transition-colors duration-200 hover:bg-canvas focus-visible:outline-2 focus-visible:outline-accent"
            >
              <module.icon aria-hidden="true" size={16} />
              <span>{module.label}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-4 border-t border-line pt-4">
        <SignOutButton />
      </div>
    </Dialog>
  );
}
