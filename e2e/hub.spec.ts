import { expect, test, type Page } from '@playwright/test';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

async function signIn(page: Page, email: string, opts: { unverified?: boolean } = {}) {
  await page.goto('/');
  await page.getByRole('link', { name: /Sign in/ }).click();
  await expect(page).toHaveURL(/localhost:8788\/authorize/);
  if (opts.unverified) {
    await page.getByPlaceholder('someone@example.test').fill(email);
    await page.getByLabel(/unverified/).check();
    await page.getByRole('button', { name: 'Sign in with the email above' }).click();
  } else {
    await page.getByRole('button', { name: new RegExp(email.replace(/[.@]/g, '\\$&')) }).click();
  }
}

const isPhone = (name: string) => name !== 'laptop';

test.describe('sign-in, access and sign-out', () => {
  for (const [label, email] of [
    ['Rubiey', 'rubieysuhaimi@arselaresources.com.au'],
    ['Keith', 'keithsymondson@arselaresources.com.au'],
  ]) {
    test(`${label} signs in as admin, sees every company and app, and signing out ends the session`, async ({ page }) => {
      await signIn(page, email);
      await expect(page.getByRole('heading', { name: 'Feedback queue' })).toBeVisible();
      await expect(page.getByRole('link', { name: 'Admin' })).toBeVisible();
      const me = await page.evaluate(() => fetch('/api/me').then((r) => r.json()));
      expect(me.user.is_admin).toBe(true);
      expect(me.companies).toHaveLength(4);
      expect(me.applications.length).toBeGreaterThanOrEqual(8);
      await page.getByRole('link', { name: 'Admin' }).click();
      await expect(page.getByRole('heading', { name: 'Administration' })).toBeVisible();
      await page.getByRole('button', { name: 'Sign out' }).click();
      await expect(page.getByText('You have been signed out.')).toBeVisible();
      expect(await page.evaluate(() => fetch('/api/me').then((r) => r.status))).toBe(401);
      await page.goto('/admin');
      await expect(page.getByRole('link', { name: /Sign in/ })).toBeVisible();
    });
  }

  test('an unverified admin email is refused', async ({ page }) => {
    await signIn(page, 'rubieysuhaimi@arselaresources.com.au', { unverified: true });
    await expect(page.getByRole('alert')).toContainText('has not verified your email');
    expect(await page.evaluate(() => fetch('/api/me').then((r) => r.status))).toBe(401);
  });

  test('a company-domain address signs up as staff (never admin); other domains are refused', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: /Sign in/ }).click();
    await page.getByPlaceholder('someone@example.test').fill('new.person@arselaresources.com.au');
    await page.getByRole('button', { name: 'Sign in with the email above' }).click();
    await expect(page.getByRole('heading', { name: 'Feedback queue' })).toBeVisible();
    const me = await page.evaluate(() => fetch('/api/me').then((r) => r.json()));
    expect(me.user.is_admin).toBe(false);
    expect(await page.evaluate(() => fetch('/api/admin/overview').then((r) => r.status))).toBe(403);
    await page.evaluate(() => fetch('/auth/logout', { method: 'POST', headers: { 'x-requested-with': 'feedback-hub' } }));
    await page.goto('/');
    await page.getByRole('link', { name: /Sign in/ }).click();
    await page.getByPlaceholder('someone@example.test').fill('someone@gmail.com');
    await page.getByRole('button', { name: 'Sign in with the email above' }).click();
    await expect(page.getByRole('alert')).toContainText('has not been given access');
  });

  test('staff cannot open admin pages or another company’s tickets', async ({ page }) => {
    await signIn(page, 'mv.reporter@example.test');
    await expect(page.getByRole('heading', { name: 'Feedback queue' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Admin' })).toHaveCount(0);
    await page.goto('/admin');
    await expect(page.getByText('Admin access required.')).toBeVisible();
    expect(await page.evaluate(() => fetch('/api/admin/overview').then((r) => r.status))).toBe(403);
    const list = await page.evaluate(() => fetch('/api/issues?limit=200').then((r) => r.json()));
    expect(list.total).toBeGreaterThan(0);
    expect(new Set(list.items.map((i: { company_name: string }) => i.company_name))).toEqual(new Set(['Maida Vale']));
    // Find an SFR ticket as admin context is unavailable here; fixture FH-00004 belongs to Arsela Resources, FH-00003 to SFR.
    const sfr = await page.evaluate(() => fetch('/api/issues/FH-00003').then((r) => r.status));
    expect(sfr).toBe(404);
    await page.goto('/issues/FH-00003');
    await expect(page.getByRole('alert')).toContainText('Issue not found');
  });
});

test.describe('reporting and triage', () => {
  test('quick-log with screenshots, keyboard open, then reopen from the queue', async ({ page }, info) => {
    await signIn(page, 'mv.reporter@example.test');
    await page.getByRole('button', { name: '+ Log Feedback' }).click();
    const dialog = page.getByRole('dialog', { name: 'Log Feedback' });
    await expect(dialog).toBeVisible();
    // Single eligible company is preselected.
    await expect(dialog.getByRole('combobox', { name: /Reporting company/ })).toHaveValue(/\d+/);
    await dialog.getByRole('combobox', { name: /Application/ }).selectOption({ label: 'Coordinatra' });
    await dialog.getByRole('button', { name: 'Feature Request' }).click();
    const title = `E2E ${info.project.name} ${Date.now()}`;
    await dialog.getByRole('textbox', { name: /Title/ }).fill(title);
    await dialog.getByRole('textbox', { name: /Short description/ }).fill('Allow half-day leave requests.');
    await dialog.getByTestId('file-input').setInputFiles([
      { name: 'one.png', mimeType: 'image/png', buffer: PNG },
      { name: 'two.png', mimeType: 'image/png', buffer: PNG },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('nope') },
    ]);
    await expect(dialog.getByText(/Use a PNG or JPEG picture/)).toBeVisible();
    await dialog.getByRole('button', { name: 'Remove notes.txt' }).click();

    if (isPhone(info.project.name)) {
      // Simulate the on-screen keyboard shrinking the viewport while a field has focus.
      const vp = page.viewportSize()!;
      await dialog.getByRole('textbox', { name: /Short description/ }).focus();
      await page.setViewportSize({ width: vp.width, height: Math.round(vp.height * 0.55) });
      const save = dialog.getByRole('button', { name: 'Save feedback' });
      await expect(save).toBeInViewport();
      const box = await save.boundingBox();
      expect(box!.y + box!.height).toBeLessThanOrEqual(Math.round(vp.height * 0.55) + 1);
      await save.click();
      await page.setViewportSize(vp);
    } else {
      await dialog.getByRole('button', { name: 'Save feedback' }).click();
    }
    const toast = page.getByRole('status').filter({ hasText: /Saved as FH-\d{5}/ });
    await expect(toast).toBeVisible();
    const ref = (await toast.textContent())!.match(/FH-\d{5}/)![0];
    await expect(dialog).toBeHidden();

    await page.getByRole('searchbox').fill(ref);
    const row = isPhone(info.project.name) ? page.locator(`.issue-list li[data-ref="${ref}"] button`) : page.locator(`table.issues tr[data-ref="${ref}"]`);
    await row.click();
    await expect(page).toHaveURL(new RegExp(`/issues/${ref}`));
    const panel = page.getByRole('dialog', { name: title });
    await expect(panel.getByRole('heading', { name: 'Pictures and videos (2)' })).toBeVisible();
    await panel.getByRole('button', { name: /View one.png full size/ }).click();
    await expect(page.getByRole('dialog', { name: 'one.png' })).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('the submitter edits, then deletes, their own ticket', async ({ page }, info) => {
    await signIn(page, 'mv.reporter@example.test');
    await page.getByRole('button', { name: '+ Log Feedback' }).click();
    const dialog = page.getByRole('dialog', { name: 'Log Feedback' });
    await dialog.getByRole('combobox', { name: /Application/ }).selectOption({ label: 'Coordinatra' });
    const title = `Edit me ${info.project.name} ${Date.now()}`;
    await dialog.getByRole('group', { name: 'Priority' }).getByRole('button', { name: 'High' }).click();
    await dialog.getByRole('textbox', { name: /Title/ }).fill(title);
    await dialog.getByRole('textbox', { name: /Short description/ }).fill('First version.');
    await dialog.getByRole('button', { name: 'Save feedback' }).click();
    const toast = page.getByRole('status').filter({ hasText: /Saved as FH-\d{5}/ });
    const ref = (await toast.textContent())!.match(/FH-\d{5}/)![0];
    await page.getByRole('searchbox').fill(ref);
    const row = isPhone(info.project.name) ? page.locator(`.issue-list li[data-ref="${ref}"] button`) : page.locator(`table.issues tr[data-ref="${ref}"]`);
    await row.click();

    let panel = page.getByRole('dialog', { name: title });
    // The submitter's chosen priority is kept, and a developer was assigned automatically.
    await expect(panel.getByText('High', { exact: true })).toBeVisible();
    await expect(panel.getByText('Assigned automatically', { exact: true })).toBeVisible();
    await expect(panel.getByText('Assigned automatically (submitter)')).toBeVisible();
    await panel.getByRole('button', { name: 'Edit ticket' }).click();
    const form = panel.getByRole('form', { name: 'Edit ticket' });
    await form.getByRole('textbox', { name: /^Title/ }).fill(`${title} (edited)`);
    await form.getByRole('textbox', { name: /^Description/ }).fill('Second version.');
    await form.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Ticket updated' })).toBeVisible();
    panel = page.getByRole('dialog', { name: `${title} (edited)` });
    await expect(panel.getByText('Second version.')).toBeVisible();
    await expect(panel.getByText(/edited the description/)).toBeVisible();

    await panel.getByRole('button', { name: 'Delete ticket' }).click();
    await panel.getByRole('button', { name: 'Yes, delete ticket' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Ticket deleted' })).toBeVisible();
    await expect(panel).toBeHidden();
    await expect(row).toHaveCount(0);
  });

  test('laptop: filter, open, assign and update with the keyboard, keeping filters', async ({ page }, info) => {
    test.skip(info.project.name !== 'laptop', 'laptop keyboard flow');
    await signIn(page, 'coord.one@example.test');
    await page.getByRole('combobox', { name: 'Status' }).selectOption('open');
    const listed = page.waitForResponse((r) => /\/api\/issues\?.*app=\d+/.test(r.url()));
    await page.getByRole('combobox', { name: 'Application' }).selectOption({ label: 'Costentra' });
    await listed;
    await expect(page).toHaveURL(/status=open/);
    const first = page.locator('table.issues tbody tr').first();
    const ref = await first.getAttribute('data-ref');
    // Keyboard: focus the reference link and press Enter.
    await first.locator('a').focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/issues/${ref}\\?.*status=open`));
    const panel = page.getByRole('dialog');
    await panel.getByRole('combobox', { name: 'Priority' }).focus();
    await panel.getByRole('combobox', { name: 'Priority' }).selectOption('high');
    await panel.getByRole('combobox', { name: 'Assigned developer / owner' }).selectOption({ label: 'Dev One' });
    await panel.getByRole('button', { name: 'Save triage' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Triage saved')).toBeVisible();
    await expect(panel.getByText('set priority from')).toBeVisible();
    // Quick reassignment from the details, e.g. when the developer is on leave.
    await panel.getByRole('button', { name: 'Change assigned developer' }).click();
    await panel.getByRole('combobox', { name: 'Assigned developer', exact: true }).selectOption({ label: 'Keith Symondson' });
    await panel.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Developer changed')).toBeVisible();
    await expect(panel.getByText('changed developer from Dev One to Keith Symondson')).toBeVisible();
    await panel.getByRole('button', { name: 'Start work' }).click();
    await expect(panel.getByText('In Progress').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page).toHaveURL(/\/\?.*status=open/);
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveValue('open');
  });

  test('dashboard counts open the matching list and keep the company filter', async ({ page }) => {
    await signIn(page, 'keithsymondson@arselaresources.com.au');
    await expect(page.getByRole('heading', { name: 'Feedback queue' })).toBeVisible();
    // Search, Company, Application and Status stay visible on every screen size.
    for (const name of ['Company', 'Application', 'Status']) await expect(page.getByRole('combobox', { name })).toBeVisible();
    await expect(page.getByRole('searchbox')).toBeVisible();
    const dash = page.waitForResponse((r) => /\/api\/issues\/dashboard\?company=\d+/.test(r.url()));
    await page.getByRole('combobox', { name: 'Company' }).selectOption({ label: 'SFR' });
    const counts = (await (await dash).json()).counts as Record<string, number>;
    // Four headline counts reflect the company filter.
    await expect(page.getByTestId('tile-open').locator('.n')).toHaveText(String(counts.open));
    await expect(page.getByTestId('tile-critical').locator('.n')).toHaveText(String(counts.critical));
    // Bug/feature counts live in the expandable summary.
    await page.getByRole('button', { name: 'Full summary' }).click();
    const tile = page.getByTestId('tile-bugs');
    await expect(tile.locator('.n')).toHaveText(String(counts.bugs));
    await tile.click();
    await expect(page).toHaveURL(/type=bug/);
    await expect(page).toHaveURL(/company=\d+/);
    await expect(page.locator('.pager')).toContainText(`of ${counts.bugs}`);
    // Active filter chips, then Clear all.
    await expect(page.getByRole('button', { name: /Remove filter Company: SFR/ })).toBeVisible();
    await page.getByRole('button', { name: 'Clear all' }).click();
    await expect(page.getByRole('button', { name: /Remove filter/ })).toHaveCount(0);
    // Type and friends are under More filters.
    await page.getByRole('button', { name: /More filters/ }).click();
    await page.getByRole('combobox', { name: 'Priority' }).selectOption({ label: 'Critical' });
    await expect(page).toHaveURL(/priority=critical/);
  });
});
