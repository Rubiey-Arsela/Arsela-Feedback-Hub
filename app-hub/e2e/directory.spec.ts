import { expect, test } from '@playwright/test';

const FEEDBACK = 'https://feedback.example.test/';
const SOW_APPS: [name: string, url: string | null][] = [
  ['Arsela Feedback Hub', FEEDBACK],
  ['CoProjecta', 'https://coprojecta.pages.dev/api/auth/arsela/start'],
  ['Coordinatra', 'https://coordinatra.pages.dev/'],
  ['Maida Vale Weekly Brief', 'https://maida-vale-weekly-brief.pages.dev/auth/arsela/start'],
  ['Costentra', 'https://costentra-site.pages.dev/'],
  ['WiraSafe', 'https://whsapp-admin.pages.dev/'],
  ['Beacon by Arsela', 'https://beacon-arsela.pages.dev/api/auth/arsela/start'],
  ['Haqsetara', 'https://humanrightsos.pages.dev/login'],
  ['Evolusi Learning', 'https://evolusilearning.com/en/home'],
  ['Comentrix', 'https://comentrix.pages.dev/'],
];

const card = (page: import('@playwright/test').Page, name: string) => page.locator(`li.card[data-app="${name}"]`);

// Synthetic local accounts from scripts/seed-identity.mjs. Admins can open every app;
// example.test is not one of the four company domains, so staff there can only open Feedback Hub.
const ADMIN = { email: 'admin@example.test', password: 'local-admin-password' };
const STAFF = { email: 'staff@example.test', password: 'local-staff-password' };

async function signInFromDirectory(page: import('@playwright/test').Page, who: { email: string; password: string }) {
  await page.goto('/');
  await page.locator('.signin-banner').getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Email address').fill(who.email);
  await page.getByLabel('Password', { exact: true }).fill(who.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(`Signed in as ${who.email}`)).toBeVisible();
}

test.describe('signed out', () => {
  test('everyone sees every app; only apps open to everyone open without signing in', async ({ page }) => {
    await page.goto('/');
    for (const [name, url] of SOW_APPS) {
      const c = card(page, name);
      await expect(c.getByRole('heading', { name })).toBeVisible();
      if (name === 'Arsela Feedback Hub' || name === 'Evolusi Learning' || name === 'Comentrix') await expect(c.getByRole('link', { name: /Open app/ })).toHaveAttribute('href', url!);
      else if (url) {
        await expect(c.getByRole('link')).toHaveCount(0);
        await expect(c.getByRole('button', { name: new RegExp(`Sign in to open ${name}`) })).toBeVisible();
      }
    }
    // No other app address reaches a signed-out browser.
    const html = await page.content();
    expect(html).not.toContain('whsapp-admin.pages.dev');
    await card(page, 'Beacon by Arsela').getByRole('button', { name: /Sign in to open/ }).click();
    await expect(page.getByRole('heading', { name: 'Sign in to your apps' })).toBeVisible();
    await page.getByRole('link', { name: '← Back to apps' }).click();
    await expect(card(page, 'Coordinatra')).toBeVisible();
  });

  test('staff see a lock and “Request access” on apps their company does not get', async ({ page }) => {
    await signInFromDirectory(page, STAFF);
    await expect(card(page, 'Arsela Feedback Hub').getByRole('link', { name: /Open app/ })).toBeVisible();
    const wira = card(page, 'WiraSafe');
    await expect(wira).toHaveAttribute('data-access', 'locked');
    await expect(wira).toContainText('You don’t have access yet.');
    await expect(wira.getByRole('link', { name: /Request access to WiraSafe/ })).toHaveAttribute('href', FEEDBACK);
    await expect(wira.getByRole('link', { name: /Open app/ })).toHaveCount(0);
  });
});

test.describe('signed in with access to every app', () => {
test.beforeEach(async ({ page }) => {
  await signInFromDirectory(page, ADMIN);
  // Wait for the signed-in list (with links), not the signed-out one it replaces.
  await expect(card(page, 'Coordinatra').getByRole('link', { name: /Open app/ })).toBeVisible();
});

test('feedback button is at the top and opens the configured Feedback Hub', async ({ page }) => {
  const btn = page.getByRole('link', { name: /Report an issue or share feedback/ });
  await expect(btn).toBeVisible();
  await expect(btn).toHaveAttribute('href', FEEDBACK);
  await expect(btn).toHaveAttribute('target', '_blank');
  const box = (await btn.boundingBox())!;
  expect(box.y + box.height).toBeLessThan(page.viewportSize()!.height / 2);
  // The Feedback Hub card is highlighted and goes to the same place.
  const fh = card(page, 'Arsela Feedback Hub');
  await expect(fh).toHaveClass(/card-featured/);
  await expect(fh.getByRole('link', { name: /Open app Arsela Feedback Hub/ })).toHaveAttribute('href', FEEDBACK);
});

test('every SOW app is listed with its own icon, description and link', async ({ page }) => {
  for (const [name, url] of SOW_APPS) {
    const c = card(page, name);
    await expect(c.getByRole('heading', { name })).toBeVisible();
    await expect(c.locator('.app-icon')).toBeVisible();
    await expect(c.locator('.card-desc')).not.toBeEmpty();
    if (url) {
      const link = c.getByRole('link', { name: new RegExp(`Open app ${name}`) });
      await expect(link).toHaveAttribute('href', url);
      await expect(link).toHaveAttribute('target', '_blank');
    } else {
      await expect(c.getByRole('link')).toHaveCount(0);
      await expect(c).toContainText('Link to be confirmed');
    }
    // No install options are configured yet (CoProjecta's in the mockup was illustrative).
    await expect(c.getByRole('button', { name: /Install options/ })).toHaveCount(0);
  }
  const icons = await page.locator('li.card .app-icon').evaluateAll((els) => els.map((e) => (e as HTMLImageElement).src));
  expect(new Set(icons.slice(0, SOW_APPS.length)).size).toBe(SOW_APPS.length);
});

test('three columns on a laptop, one column on a phone', async ({ page }, info) => {
  const xs = await page.locator('li.card').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().left)));
  const columns = new Set(xs).size;
  expect(columns).toBe(info.project.name === 'laptop' ? 3 : 1);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test('search filters by name, description and shows an empty state', async ({ page }) => {
  const search = page.getByRole('searchbox', { name: 'Search apps' });
  await search.fill('leave');
  await expect(page.locator('li.card')).toHaveCount(1);
  await expect(card(page, 'Coordinatra')).toBeVisible();
  await expect(page.getByRole('status')).toHaveText('1 app matches your search');

  await search.fill('RECEIPTS');
  await expect(page.locator('li.card')).toHaveCount(1);
  await expect(card(page, 'Costentra')).toBeVisible();

  await search.fill('weekly brief');
  await expect(card(page, 'Maida Vale Weekly Brief')).toBeVisible();
  await expect(page.locator('li.card')).toHaveCount(1);

  await search.fill('zzzz');
  await expect(page.getByText('No apps match “zzzz”.')).toBeVisible();
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(card(page, 'Haqsetara')).toBeVisible();
});

test('tapping a card opens the app in a new tab', async ({ page, context }) => {
  await context.route('https://coordinatra.pages.dev/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<title>Coordinatra stub</title>' }));
  // Tap the description text, not the link: the whole card is the target.
  await card(page, 'Coordinatra').scrollIntoViewIfNeeded();
  const box = (await card(page, 'Coordinatra').locator('.card-desc').boundingBox())!;
  const [popup] = await Promise.all([context.waitForEvent('page'), page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)]);
  await popup.waitForLoadState();
  expect(popup.url()).toBe('https://coordinatra.pages.dev/');
  await popup.close();
});
});
