import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// Runs against the Firebase Auth emulator (started by `npm run test:e2e`). Firestore is not running,
// so cloud sync is expected to fail gracefully while local behaviour is checked.
const PROJECT_ID = 'demo-rx-office';
const AUTH_EMULATOR = 'http://127.0.0.1:9099';
const PASSWORD = 'abcdefg1';

const MODULE_LABELS: Record<string, string> = {
  thoughts: 'My Thoughts',
  notes: 'My Notes',
  routine: 'My Routine',
  planner: 'My Planner',
  tables: 'My Tables',
  documents: 'My Documents',
  projects: 'My Projects',
  progress: 'My Progress',
  calendar: 'Calendar',
};

const uniqueEmail = (): string =>
  `ada+${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;

async function register(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto('/register');
  await page.getByLabel('Full name').fill('Ada Lovelace');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByLabel('Confirm password').fill(password);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByRole('heading', { name: 'Welcome back, Ada' })).toBeVisible();
}

async function signIn(page: Page, email: string, password = PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

async function signOutFromSettings(page: Page): Promise<void> {
  await page.goto('/settings');
  await page.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** Reads the newest password-reset code from the Auth emulator's REST endpoint. */
async function latestResetCode(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.get(`${AUTH_EMULATOR}/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
  expect(response.ok()).toBeTruthy();
  const body = (await response.json()) as {
    oobCodes: Array<{ email: string; oobCode: string; requestType: string }>;
  };
  const match = body.oobCodes.filter((code) => code.email === email && code.requestType === 'PASSWORD_RESET').at(-1);
  if (!match) throw new Error(`No password reset code found for ${email}`);
  return match.oobCode;
}

test('registers, lands on the dashboard, and keeps the session after a reload', async ({ page }) => {
  await register(page, uniqueEmail());
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Welcome back, Ada' })).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test('signs out and signs back in to the same account', async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email);
  await signOutFromSettings(page);
  await signIn(page, email);
  // Sign-in returns the user to the page they left (/settings), so wait for it to finish and then open the dashboard.
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Welcome back, Ada' })).toBeVisible();
});

test('a wrong password shows a clear error and stays on the sign-in page', async ({ page }) => {
  const email = uniqueEmail();
  await register(page, email);
  await signOutFromSettings(page);
  await signIn(page, email, 'wrongpass9');
  await expect(page.getByRole('alert')).toContainText('Incorrect email or password.');
  await expect(page).toHaveURL(/\/login$/);
});

test('forgot password sends a reset link, and the reset page completes the reset', async ({ page, request }) => {
  const email = uniqueEmail();
  await register(page, email);
  await signOutFromSettings(page);

  await page.goto('/forgot-password');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Send reset link' }).click();
  await expect(page.getByText('a reset link is on its way', { exact: false })).toBeVisible();

  const oobCode = await latestResetCode(request, email);
  await page.goto(`/reset-password?mode=resetPassword&oobCode=${oobCode}`);
  await expect(page.getByText(`For ${email}`)).toBeVisible();
  await page.getByLabel('New password', { exact: true }).fill('newpass99');
  await page.getByLabel('Confirm new password').fill('newpass99');
  await page.getByRole('button', { name: 'Save new password' }).click();
  await expect(page.getByText('Your password has been reset.')).toBeVisible();

  await signIn(page, email, 'newpass99');
  await expect(page.getByRole('heading', { name: 'Welcome back, Ada' })).toBeVisible();
});

test('protected pages redirect signed-out visitors to sign-in', async ({ page }) => {
  await page.goto('/notes');
  await expect(page).toHaveURL(/\/login$/);
});

test('unknown routes show the 404 page', async ({ page }) => {
  await register(page, uniqueEmail());
  await page.goto('/no-such-page');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
});

test('every module route loads with a Planned placeholder and a disabled control', async ({ page }) => {
  await register(page, uniqueEmail());
  for (const [slug, label] of Object.entries(MODULE_LABELS)) {
    await page.goto(`/${slug}`);
    await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
    await expect(page.getByText('Planned – Phase 2').first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'New item' })).toBeDisabled();
  }
});

test('dashboard tiles open their module', async ({ page }) => {
  await register(page, uniqueEmail());
  await page.getByRole('main').getByRole('link', { name: /My Notes/ }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole('heading', { level: 1, name: 'My Notes' })).toBeVisible();
});

test('theme and accent choices apply at once and survive a reload', async ({ page }) => {
  await register(page, uniqueEmail());
  await page.goto('/settings');
  // The radio input is visually hidden inside its label, so click the label text.
  await page.getByText('dark', { exact: true }).click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await page.getByRole('button', { name: 'Violet' }).click();
  await expect(page.getByRole('button', { name: 'Violet' })).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const accent = await page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
  expect(accent.trim()).toBe('#7c3aed');
});

test('saving a display name confirms on the profile', async ({ page }) => {
  await register(page, uniqueEmail());
  await page.goto('/settings');
  await page.getByLabel('Display name').fill('Ada L.');
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile saved.')).toBeVisible();
});

test('an offline banner appears when the connection drops and clears when it returns', async ({ page, context }) => {
  await register(page, uniqueEmail());
  await context.setOffline(true);
  await expect(page.getByText("You're offline.")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("You're offline.")).toBeHidden();
});

test('shows the sidebar on desktop and bottom navigation on mobile', async ({ page }, testInfo) => {
  await register(page, uniqueEmail());
  if (testInfo.project.name === 'mobile') {
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Modules' })).toBeHidden();
    await page.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' }).click();
    await expect(page.getByRole('dialog', { name: 'All modules' })).toBeVisible();
    await page.getByRole('button', { name: 'My Tables' }).click();
    await expect(page).toHaveURL(/\/tables$/);
  } else {
    await expect(page.getByRole('navigation', { name: 'Modules' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Primary' })).toBeHidden();
  }
});
