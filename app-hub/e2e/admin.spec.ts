import { expect, test, type Page } from '@playwright/test';

// Synthetic local accounts from scripts/seed-identity.mjs.
const ADMIN = { email: 'admin@example.test', password: 'local-admin-password' };
const STAFF = { email: 'staff@example.test', password: 'local-staff-password' };

async function signIn(page: Page, who: { email: string; password: string }) {
  await page.goto('/admin');
  await page.getByLabel('Email address').fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  // Signing in lands on the app directory.
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('li.card').first()).toBeVisible();
}

async function signInToAdmin(page: Page, who: { email: string; password: string }) {
  await signIn(page, who);
  await page.getByRole('link', { name: 'Manage apps' }).click();
  await expect(page).toHaveURL(/\/admin$/);
}

const row = (page: Page, name: string) => page.locator(`li.admin-row[data-app="${name}"]`);
const card = (page: Page, name: string) => page.locator(`li.card[data-app="${name}"]`);

test('non-admin staff cannot edit the directory', async ({ page }) => {
  await signIn(page, STAFF);
  await expect(page.getByRole('link', { name: 'Manage apps' })).toHaveCount(0);
  await page.goto('/admin');
  await expect(page.getByRole('alert')).toContainText('does not have admin access');
  await expect(page.getByRole('button', { name: 'Add app' })).toHaveCount(0);
  // The server refuses too, whatever the page shows.
  const h = { 'x-requested-with': 'app-hub', 'content-type': 'application/json' };
  expect((await page.request.get('/api/admin/apps')).status()).toBe(403);
  expect((await page.request.patch('/api/admin/apps/2', { headers: h, data: { visible: false } })).status()).toBe(403);
  expect((await page.request.post('/api/admin/reorder', { headers: h, data: { ids: [] } })).status()).toBe(403);
  await page.goto('/');
  await expect(card(page, 'CoProjecta')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Manage apps' })).toHaveCount(0);
});

test('signed-out visitors are asked to sign in, and the server refuses them', async ({ page }) => {
  await page.goto('/admin');
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  await page.getByRole('button', { name: 'Show password' }).click();
  await expect(page.getByLabel('Password', { exact: true })).toHaveAttribute('type', 'text');
  expect((await page.request.get('/api/admin/apps')).status()).toBe(401);
});

test('staff still on their starting password are sent to Feedback Hub first', async ({ page }) => {
  await page.goto('/admin');
  await page.getByLabel('Email address').fill('newstarter@example.test');
  await page.getByLabel('Password', { exact: true }).fill('whatever-they-try');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Feedback Hub');
});

test('an admin adds an app, changes its link, adds install options and hides it', async ({ page }, info) => {
  const name = `Pilot ${info.project.name}`;
  await signInToAdmin(page, ADMIN);
  await page.getByRole('button', { name: 'Add app' }).click();
  await page.getByLabel('App name').fill(name);
  await page.getByLabel('One-line description').fill('Pilot rollout tracker');
  await page.getByLabel(/Category/).fill('Operations');
  await page.getByLabel(/Launch URL/).fill('https://pilot.example.test/');
  await page.getByRole('button', { name: 'Add app', exact: true }).last().click();
  await expect(row(page, name)).toBeVisible();

  await page.goto('/');
  let c = card(page, name);
  await expect(c.getByRole('link', { name: new RegExp(`Open app ${name}`) })).toHaveAttribute('href', 'https://pilot.example.test/');
  await expect(c).toContainText('Operations');
  await expect(c.getByRole('button', { name: /Install options/ })).toHaveCount(0);

  // Update its link and add one approved and one unapproved install option.
  await page.goto('/admin');
  await row(page, name).getByRole('button', { name: `Edit ${name}` }).click();
  await page.getByLabel(/Launch URL/).fill('https://pilot.example.test/v2');
  await page.getByLabel('Android', { exact: true }).check();
  await page.getByLabel(/Google Play link/).fill('https://play.google.com/store/apps/details?id=test.pilot');
  await page.locator('.install-edit').filter({ hasText: 'Android' }).getByLabel(/I have checked this option/).check();
  await page.getByLabel('iPhone and iPad', { exact: true }).check();
  await page.getByLabel(/App Store link/).fill('https://apps.apple.com/app/id000');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row(page, name)).toContainText('1 install option');
  await expect(row(page, name)).toContainText('1 not yet approved');

  await page.goto('/');
  c = card(page, name);
  await expect(c.getByRole('link', { name: new RegExp(`Open app ${name}`) })).toHaveAttribute('href', 'https://pilot.example.test/v2');
  const toggle = c.getByRole('button', { name: new RegExp(`Install options for ${name}`) });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(c.getByRole('link', { name: /Get it on Google Play/ })).toHaveAttribute('href', 'https://play.google.com/store/apps/details?id=test.pilot');
  await expect(c.getByText('iPhone and iPad')).toHaveCount(0);
  if (info.project.name === 'android') await expect(c.locator('.install-item').first()).toContainText('This device');

  // Hide it: gone from the directory, still listed (hidden) for admins after a reload.
  await page.goto('/admin');
  await row(page, name).getByRole('button', { name: `Hide ${name}` }).click();
  await expect(row(page, name)).toContainText('Hidden');
  await page.goto('/');
  await expect(card(page, 'Coordinatra')).toBeVisible();
  await expect(card(page, name)).toHaveCount(0);
  await page.goto('/admin');
  await expect(row(page, name)).toContainText('Hidden');

  // Clean up so each device run starts the same.
  page.once('dialog', (d) => d.accept());
  await row(page, name).getByRole('button', { name: `Edit ${name}` }).click();
  await page.getByRole('button', { name: 'Delete app' }).click();
  await expect(row(page, name)).toHaveCount(0);
});

test('an admin reorders apps and the directory follows', async ({ page }) => {
  await signInToAdmin(page, ADMIN);
  await row(page, 'CoProjecta').getByRole('button', { name: 'Move CoProjecta up' }).click();
  await expect(page.getByRole('status')).toHaveText(/CoProjecta moved to position 1/);
  await expect(page.getByRole('button', { name: 'Move CoProjecta down' })).toBeFocused();
  await page.goto('/');
  await expect(page.locator('li.card').first()).toHaveAttribute('data-app', 'CoProjecta');
  await page.goto('/admin');
  await row(page, 'CoProjecta').getByRole('button', { name: 'Move CoProjecta down' }).click();
  await expect(page.getByRole('status')).toHaveText(/CoProjecta moved to position 2/);
  await page.goto('/');
  await expect(page.locator('li.card').first()).toHaveAttribute('data-app', 'Arsela Feedback Hub');
});

test('an admin sets which companies can open an app, and allows one person', async ({ page }) => {
  await signInToAdmin(page, ADMIN);
  // The seeded rules show on each row.
  await expect(row(page, 'Arsela Feedback Hub').locator('.tag-access')).toHaveText('Open to everyone');
  await expect(row(page, 'WiraSafe').locator('.tag-access')).toHaveText('Arsela Resources');
  await expect(row(page, 'CoProjecta').locator('.tag-access')).toContainText('Maida Vale');

  await page.getByRole('button', { name: 'Edit WiraSafe' }).click();
  const who = page.getByRole('group', { name: 'Who can open it' });
  await expect(who.getByRole('checkbox', { name: /Arsela Resources/ })).toBeChecked();
  await expect(who.getByRole('checkbox', { name: /SFR/ })).not.toBeChecked();
  await who.getByRole('checkbox', { name: /SFR/ }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row(page, 'WiraSafe').locator('.tag-access')).toHaveText('Arsela Resources, SFR');
  // Put it back.
  await page.getByRole('button', { name: 'Edit WiraSafe' }).click();
  await page.getByRole('group', { name: 'Who can open it' }).getByRole('checkbox', { name: /SFR/ }).uncheck();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row(page, 'WiraSafe').locator('.tag-access')).toHaveText('Arsela Resources');

  // People: allow staff@example.test into WiraSafe, check the directory, then reset.
  await page.getByRole('link', { name: 'People and access' }).click();
  await page.getByLabel('Work email').fill(STAFF.email);
  await page.getByRole('button', { name: 'Look up' }).click();
  const wira = page.locator('li.people-app[data-app="WiraSafe"]');
  await expect(wira).toContainText('Cannot open');
  await wira.getByRole('combobox', { name: 'Access to WiraSafe' }).selectOption('grant');
  await expect(wira).toContainText('Can open · Allowed for this person');
  await expect(page.locator('table.overrides')).toContainText(STAFF.email);

  const staff = await page.context().browser()!.newContext();
  const sp = await staff.newPage();
  await signIn(sp, STAFF);
  await expect(card(sp, 'WiraSafe').getByRole('link', { name: /Open app WiraSafe/ })).toBeVisible();
  await expect(card(sp, 'Coordinatra')).toHaveAttribute('data-access', 'locked');
  await staff.close();

  await wira.getByRole('combobox', { name: 'Access to WiraSafe' }).selectOption('default');
  await expect(wira).toContainText('Cannot open');
  await expect(page.getByText('No one yet.')).toBeVisible();
});
