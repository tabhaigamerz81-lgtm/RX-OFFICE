import { useCallback, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Outlet } from 'react-router';
import { BottomNav, Sidebar, Topbar } from '@/components/navigation';
import { SyncBanner } from '@/components/SyncBanner';
import { Button, Dialog } from '@/components/ui';
import { useAndroidBackButton } from './useNativeShell';

/** Signed-in layout: persistent sidebar on tablet/desktop, bottom navigation on mobile and Android. */
export function AppShell() {
  const [exitOpen, setExitOpen] = useState(false);
  const onExitRequested = useCallback(() => setExitOpen(true), []);
  useAndroidBackButton(onExitRequested);

  return (
    <div className="min-h-dvh bg-canvas text-ink md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>
      <Sidebar className="sticky top-0 hidden h-dvh md:flex" />
      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        <Topbar />
        <SyncBanner />
        <main id="main" tabIndex={-1} className="flex-1 px-4 pt-6 pb-24 focus:outline-none md:px-8 md:pb-10">
          <Outlet />
        </main>
      </div>
      <BottomNav className="md:hidden" />
      <Dialog open={exitOpen} title="Exit RX OFFICE?" onClose={() => setExitOpen(false)}>
        <p className="text-sm text-muted">Your changes are saved on this device.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" autoFocus onClick={() => setExitOpen(false)}>
            Stay
          </Button>
          <Button variant="danger" onClick={() => void CapacitorApp.exitApp()}>
            Exit
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
