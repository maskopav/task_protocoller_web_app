import { test, expect, type Page } from '@playwright/test';
import path from 'path';

// Typed custom participant fields (docs/custom_field_types/01_spec.md): built in
// the identifiers dialog, they survive save + reload and reach the desktop app
// on /site-config. Named zz-* to run last: saving bumps the seeded protocol's version.
// SHOTS_DIR=<dir> also writes screenshots of the dialog.
const BACKEND_URL = 'http://localhost:3001';
const SITE_TOKEN = 'e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2';

async function loginAsMaster(page: Page) {
  await page.addInitScript(() => localStorage.setItem('appLanguage', 'en'));
  await page.goto('/login');
  await page.locator('input[name="email"]').fill('master@test.com');
  await page.locator('input[name="password"]').fill('1234');
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/recordings$/);
}

test('custom fields of every type are saved, reloaded and emitted', async ({ page, request }) => {
  const shot = async (name: string) => {
    if (process.env.SHOTS_DIR) await page.screenshot({ path: path.join(process.env.SHOTS_DIR, `${name}.png`) });
  };
  await page.setViewportSize({ width: 1280, height: 1000 });
  await loginAsMaster(page);
  // An earlier spec may have saved a newer version: open the current one from the list.
  await page.goto('/#/studies/1/protocols');
  await page.getByTestId('study-protocols-table').getByText('E2E Test Protocol').first().click();
  await expect(page.locator('.protocol-item')).toHaveCount(3);
  await page.getByTestId('edit-identifiers').click();
  const dialog = page.getByRole('dialog');

  const addField = async (name: string, label: string, type: string) => {
    await page.getByTestId('add-custom-identifier').click();
    const card = dialog.getByTestId('custom-identifier').last();
    await card.getByLabel(/^Name/).fill(name);
    await card.getByLabel(/^Label/).fill(label);
    await card.getByTestId('custom-field-type').selectOption(type);
    return card;
  };

  const hand = await addField('handedness', 'Handedness', 'single');
  // Save is refused while the options are empty.
  await page.getByTestId('modal-save').click();
  await expect(hand.getByTestId('custom-field-error')).toContainText('needs a label');
  // Opened by direct link, without the participant page's stylesheet: still red.
  await expect(hand.getByLabel('Option 1: label')).toHaveCSS('border-color', 'rgb(214, 60, 60)');
  await shot('1-blocked-save');
  await hand.getByLabel('Option 1: label').fill('Left-handed');
  await hand.getByLabel('Option 2: label').fill('Right-handed');
  await expect(hand.getByLabel('Option 2: saved code')).toHaveValue('right_handed');
  await hand.getByLabel('Option 2: saved code').fill('right');

  const symptoms = await addField('symptoms', 'Symptoms', 'multiple');
  await symptoms.getByLabel('Option 1: label').fill('Třes');
  await symptoms.getByLabel('Option 2: label').fill('Rigidity');
  await symptoms.getByTestId('add-field-option').click();
  await symptoms.getByLabel('Option 3: label').fill('Bradykinesia');
  await symptoms.getByRole('button', { name: 'Move option up' }).last().click();

  const weight = await addField('weight', 'Weight', 'number');
  await weight.getByLabel('Allow decimals').check();
  await weight.getByLabel('Minimum').fill('30.5');
  await weight.getByLabel('Maximum').fill('250');
  await weight.getByLabel('Unit').fill('kg');
  await addField('diagnosis_date', 'Date of diagnosis', 'date');

  const preview = dialog.getByTestId('identifier-preview');
  await expect(preview.locator('input[type="radio"]')).toHaveCount(2);
  await expect(preview.locator('input[type="checkbox"]')).toHaveCount(3);
  for (const w of [1280, 800]) {
    await page.setViewportSize({ width: w, height: 1000 });
    await hand.scrollIntoViewIfNeeded();
    await shot(`2-choices-${w}`);
    await dialog.getByTestId('custom-identifier').last().scrollIntoViewIfNeeded();
    await shot(`3-number-date-${w}`);
    await preview.scrollIntoViewIfNeeded();
    await shot(`4-preview-${w}`);
    // Nothing in the dialog may be wider than its column.
    expect(await dialog.evaluate((d) => [...d.querySelectorAll('.identifier-custom-card, .identifier-preview')].filter((e) => e.scrollWidth > e.clientWidth + 1).length)).toBe(0);
  }
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.getByTestId('modal-save').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByTestId('protocol-save').click();
  const saved = page.waitForResponse((r) => r.request().method() === 'POST' && /\/protocols$/.test(r.url().split('?')[0]));
  await page.locator('[role="dialog"] .ui-btn-primary').click();
  const { protocol_id: newId } = await (await saved).json();
  await expect(page.getByTestId('protocol-editor')).toHaveCount(0);

  // Reopened from the backend: saved codes are fixed, and an unchanged Save leaves the protocol clean.
  await page.goto(`/#/studies/1/protocols/${newId}`);
  await expect(page.locator('.protocol-item')).toHaveCount(3);
  await page.getByTestId('edit-identifiers').click();
  const reopened = dialog.getByTestId('custom-identifier').first();
  await expect(reopened.getByTestId('custom-field-type')).toHaveValue('single');
  await page.getByTestId('modal-save').click();
  await expect(page.getByTestId('protocol-save')).toBeDisabled();
  await page.getByTestId('edit-identifiers').click();
  await reopened.getByLabel('Option 1: label').fill('Left');
  await expect(reopened.getByLabel('Option 1: saved code')).toHaveValue('left_handed');
  await reopened.getByLabel('Option 1: saved code').fill('left');
  await expect(reopened.getByText('keep the old code “left_handed”')).toBeVisible();
  await shot('5-code-warning');
  await page.getByTestId('modal-cancel').click();

  const cfg = await (await request.get(`${BACKEND_URL}/site-config/${SITE_TOKEN}`)).json();
  const fields = Object.fromEntries(cfg.protocols[0].patientFields.map((f: { name: string }) => [f.name, f]));
  expect(fields.handedness).toMatchObject({ type: 'SINGLE_CHOICE', display: 'RADIO', regex: 'left_handed|right' });
  expect(fields.symptoms.options.map((o: { value: string }) => o.value)).toEqual(['tres', 'bradykinesia', 'rigidity']);
  expect(cfg.strings.en[fields.symptoms.options[0].labelKey]).toBe('Třes');
  expect(fields.weight).toMatchObject({ type: 'NUMBER', min: 30.5, max: 250, decimals: true, unit: 'kg' });
  expect(fields.diagnosis_date.type).toBe('DATE');
});
