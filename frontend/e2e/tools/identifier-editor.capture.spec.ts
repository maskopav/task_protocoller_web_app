import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Checkpoint screenshots + measurements for docs/identifier_editor/spec.md.
// Not part of the normal e2e run.
// Run: npx playwright test -c playwright.capture.config.ts identifier-editor
// CAPTURE_TAG=before|after names the output files.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.resolve(__dirname, '../../../docs/identifier_editor/screens');
const TAG = process.env.CAPTURE_TAG || 'after';

async function loginAsMaster(page: Page) {
  await page.addInitScript(() => localStorage.setItem('appLanguage', 'en'));
  await page.goto('/login');
  await page.locator('input[name="email"]').fill('master@test.com');
  await page.locator('input[name="password"]').fill('1234');
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/recordings$/);
}

// Width of every custom-field input, whether its placeholder text fits, and
// whether the inputs of one field share a common vertical centre.
const measure = (page: Page) => page.evaluate(() => {
  const dlg = document.querySelector('[role="dialog"]') as HTMLElement;
  const ctx = document.createElement('canvas').getContext('2d')!;
  const inputs = [...dlg.querySelectorAll('.identifier-custom-row input[type="text"], [data-testid="custom-identifier"] input[type="text"]')] as HTMLInputElement[];
  const fields = inputs.map((el) => {
    const cs = getComputedStyle(el);
    ctx.font = cs.font;
    const text = el.value || el.placeholder;
    const avail = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const r = el.getBoundingClientRect();
    return {
      name: el.getAttribute('aria-label') || el.closest('label')?.querySelector('span')?.textContent,
      width: Math.round(r.width),
      textClipped: ctx.measureText(text).width > avail + 1,
      centreY: Math.round(r.top + r.height / 2),
    };
  });
  const hint = dlg.querySelector('.identifier-label-hint') as HTMLElement | null;
  return {
    vw: window.innerWidth,
    dialogWidth: Math.round(dlg.getBoundingClientRect().width),
    pageHScroll: document.documentElement.scrollWidth > window.innerWidth,
    hintHeight: hint ? Math.round(hint.getBoundingClientRect().height) : null,
    fields,
    hasPreview: !!dlg.querySelector('.identifier-preview'),
    previewLabels: [...dlg.querySelectorAll('.identifier-preview label')].map((l) => l.textContent),
    previewHelp: [...dlg.querySelectorAll('.identifier-preview small')].map((l) => l.textContent),
    previewSelects: dlg.querySelectorAll('.identifier-preview select').length,
    previewBesideEditor: (() => {
      const p = dlg.querySelector('.identifier-preview');
      const e = dlg.querySelector('.identifiers-editor > .modal-settings');
      return p && e ? p.getBoundingClientRect().left > e.getBoundingClientRect().right - 1 : null;
    })(),
  };
});

test(`identifier editor: add custom field (${TAG})`, async ({ page }) => {
  fs.mkdirSync(OUT, { recursive: true });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await loginAsMaster(page);
  await page.goto('/#/studies/1/protocols/1');
  await expect(page.locator('.protocol-item')).toHaveCount(3);

  await page.getByTestId('edit-identifiers').click();
  const dialog = page.getByRole('dialog');
  await page.getByTestId('add-custom-identifier').click();
  // Second field filled in, so both the empty and the filled state are visible.
  await page.getByTestId('add-custom-identifier').click();
  const filled = dialog.locator('.identifier-custom-row, [data-testid="custom-identifier"]').last();
  // Old markup had placeholder-only inputs; new markup has visible labels.
  const isNew = (await dialog.getByTestId('custom-identifier').count()) > 0;
  const box = (newLabel: RegExp, oldIdx: number) =>
    isNew ? filled.getByLabel(newLabel) : filled.locator('input[type="text"]').nth(oldIdx);
  await box(/^Name/, 0).fill('diagnosis_code');
  await box(/^Label/, 1).fill('Diagnosis code');
  await box(/^Help text/, 2).fill('ICD-10 code from the referral letter');
  await box(/^Placeholder/, 3).fill('G20');
  await filled.locator('input.pe-mono').last().fill('[A-Z]\\d{2}(\\.\\d)?');
  await filled.locator('input[type="checkbox"]').check();
  // A catalogue field too, so the preview shows a select beside the text inputs.
  await dialog.getByRole('checkbox', { name: /^Sex/ }).check();

  const results: Record<string, unknown> = {};
  for (const w of [1280, 800]) {
    await page.setViewportSize({ width: w, height: 1000 });
    await page.waitForTimeout(150);
    results[w] = await measure(page);
    await filled.scrollIntoViewIfNeeded();
    await page.screenshot({ path: path.join(OUT, `${TAG}-${w}.png`) });
    const preview = dialog.locator('.identifier-preview');
    if (w === 800 && await preview.count()) {
      await preview.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(OUT, `${TAG}-${w}-preview.png`) });
    }
  }
  fs.writeFileSync(path.join(OUT, `measurements-${TAG}.json`), JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
});
