import { test, expect, type Page } from '@playwright/test';

// Regression coverage for two protocol-manager bugs found on `main` while
// debugging a console log full of repeated 401s on GET /projects:
//
// 1. MappingContext.refreshMappings wasn't memoized, so any effect depending
//    on it (e.g. the study page's loader) re-fired on every mappings
//    update, in a loop -- flooding the API with repeated requests.
// 2. ProtocolEditorPage never actually fetched a protocol by id -- it relied
//    entirely on React Router's `state`, which a hard refresh or a direct/
//    bookmarked link doesn't have, silently rendering an empty editor.
//
// Project id=1 ("Test Study 001") comes from artificial_data.sql; protocol
// id=1 ("E2E Test Protocol", 3 tasks) from e2e_seed.sql. Both are reseeded
// fresh before every E2E run.
const MASTER_EMAIL = 'master@test.com';
const MASTER_PASSWORD = '1234';
const PROJECT_ID = 1;
const SEEDED_PROTOCOL_ID = 1;
const SEEDED_PROTOCOL_TASK_COUNT = 3;

async function loginAsMaster(page: Page) {
  await page.goto('/login');
  await page.locator('input[name="email"]').fill(MASTER_EMAIL);
  await page.locator('input[name="password"]').fill(MASTER_PASSWORD);
  await page.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/recordings$/);
}

test('the study page does not repeatedly refetch the project list', async ({ page }) => {
  await loginAsMaster(page);
  // The Recordings home also fetches /projects; let it settle so a slow
  // request from that page is not counted against the study page.
  await page.waitForLoadState('networkidle');

  let projectsListRequests = 0;
  page.on('request', (req) => {
    if (new URL(req.url()).pathname === '/projects') projectsListRequests += 1;
  });

  await page.goto(`/#/studies/${PROJECT_ID}/protocols`);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

  // React StrictMode legitimately double-invokes mount effects in dev, so a
  // healthy mount can fire this request twice -- that's not the bug. The bug
  // was an *uncontrolled* loop: each fetch re-rendering the mappings provider
  // with a new refreshMappings identity, re-triggering the effect again. So
  // the regression check is that the count stops growing once the initial
  // mount settles, not that it equals exactly 1.
  await page.waitForTimeout(1500);
  const afterInitialMount = projectsListRequests;
  expect(afterInitialMount).toBeLessThanOrEqual(2);

  await page.waitForTimeout(1500);
  expect(projectsListRequests).toBe(afterInitialMount);
});

test('opening the protocol editor as a direct link loads the protocol from the backend', async ({ page }) => {
  await loginAsMaster(page);

  // Deliberately skip clicking through from the protocol list. React Router's
  // `state` navigation option is backed by the browser's native history.state,
  // which *survives* a same-tab reload -- so a click-then-reload test would
  // not have caught this. The real failure mode is a navigation with no
  // history.state at all: a bookmarked link, a shared URL, or typing the
  // address directly, exactly like this goto.
  await page.goto(`/#/studies/${PROJECT_ID}/protocols/${SEEDED_PROTOCOL_ID}`);

  // Without the backend fetch fallback this renders an empty editor (0
  // protocol-item rows, the "empty-protocol" placeholder shown) because there
  // is no router state to restore tasks from.
  await expect(page.locator('.protocol-item')).toHaveCount(SEEDED_PROTOCOL_TASK_COUNT);
  await expect(page.locator('.empty-protocol')).toHaveCount(0);
});

test('cancelling the participant-fields editor discards a just-added custom field (F-137)', async ({ page }) => {
  await loginAsMaster(page);
  await page.goto(`/#/studies/${PROJECT_ID}/protocols/${SEEDED_PROTOCOL_ID}`);
  await expect(page.locator('.protocol-item')).toHaveCount(SEEDED_PROTOCOL_TASK_COUNT);

  const chips = page.locator('.pe-block', { has: page.getByTestId('edit-identifiers') }).locator('.pe-tags > *');
  const before = await chips.count();

  await page.getByTestId('edit-identifiers').click();
  await page.getByTestId('add-custom-identifier').click();
  await page.getByTestId('modal-cancel').click();

  await expect(page.getByTestId('modal-cancel')).toHaveCount(0);
  await expect(chips).toHaveCount(before);
  await expect(page.locator('.ui-field-error, .error-text')).toHaveCount(0);

  // Save is blocked while the draft is invalid; Cancel then discards it.
  await page.getByTestId('edit-identifiers').click();
  await page.getByTestId('add-custom-identifier').click();
  await page.getByTestId('modal-save').click();
  await expect(page.getByTestId('modal-save')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('modal-save')).toHaveCount(0);
  await expect(chips).toHaveCount(before);
});

test('a new custom field is not red until left or saved; select fields offer no placeholder', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('appLanguage', 'en'));
  await loginAsMaster(page);
  await page.goto(`/#/studies/${PROJECT_ID}/protocols/${SEEDED_PROTOCOL_ID}`);
  await expect(page.locator('.protocol-item')).toHaveCount(SEEDED_PROTOCOL_TASK_COUNT);
  await page.getByTestId('edit-identifiers').click();
  const dialog = page.getByRole('dialog');

  // Sex/Education render as selects: no Placeholder input. Surname is free text: it keeps one.
  for (const [field, hasPlaceholder] of [[/^Sex/, false], [/^Education/, false], [/^Surname/, true]] as const) {
    const box = dialog.getByRole('checkbox', { name: field });
    if (!(await box.isChecked())) await box.check();
    const options = box.locator('xpath=ancestor::label/following-sibling::div[1]');
    await expect(options.getByText('Placeholder')).toHaveCount(hasPlaceholder ? 1 : 0);
  }

  await page.getByTestId('add-custom-identifier').click();
  const card = dialog.getByTestId('custom-identifier').last();
  const name = card.getByLabel(/^Name/);
  const label = card.getByLabel(/^Label/);
  await expect(card.locator('.name-input-error')).toHaveCount(0);
  await expect(dialog.locator('.error-text')).toHaveCount(0);

  // Leaving the empty Name marks only Name.
  await name.focus();
  await label.focus();
  await expect(name).toHaveClass(/name-input-error/);
  await expect(label).not.toHaveClass(/name-input-error/);
  // A blur only colours the border: the message would resize the dialog under the pointer.
  await expect(dialog.locator('.error-text')).toHaveCount(0);

  await label.fill('Diagnosis code');
  await name.fill('diagnosis_code');
  await expect(card.locator('.name-input-error')).toHaveCount(0);

  // On an untouched card, a wrong value shows at once, before any blur.
  await page.getByTestId('add-custom-identifier').click();
  const second = dialog.getByTestId('custom-identifier').nth(1); // stays put when a third card is added
  await second.getByLabel(/^Name/).fill('Bad Name');
  await expect(second.getByLabel(/^Name/)).toHaveClass(/name-input-error/);
  await second.getByLabel(/^Name/).fill('diagnosis_code'); // duplicate of the first card
  await expect(second.getByLabel(/^Name/)).toHaveClass(/name-input-error/);
  await expect(second.getByLabel(/^Label/)).not.toHaveClass(/name-input-error/);
  await second.getByLabel(/^Name/).fill('');
  await expect(second.locator('.name-input-error')).toHaveCount(0);
  await expect(dialog.locator('.error-text')).toHaveCount(0);

  // A blocked Save marks the existing empty inputs and shows the message. Focus is
  // still in the empty Name: one click must be enough (the blur used to move the button).
  await expect(second.getByLabel(/^Name/)).toBeFocused();
  await page.getByTestId('modal-save').click();
  await expect(second.locator('.name-input-error')).toHaveCount(2);
  await expect(dialog.locator('.error-text')).toHaveCount(1);

  // ...but a card added after it starts clean.
  await page.getByTestId('add-custom-identifier').click();
  await expect(dialog.getByTestId('custom-identifier').last().locator('.name-input-error')).toHaveCount(0);
  await expect(second.locator('.name-input-error')).toHaveCount(2);
  await page.getByTestId('modal-cancel').click();
});

for (const [name, addTestId] of [['info page', 'add-info-page'], ['instructions', 'add-instructions-page']] as const) {
  test(`cancelling the ${name} editor discards typed text and leaves the editor clean (F-139)`, async ({ page }) => {
    await loginAsMaster(page);
    await page.goto(`/#/studies/${PROJECT_ID}/protocols/${SEEDED_PROTOCOL_ID}`);
    await expect(page.locator('.protocol-item')).toHaveCount(SEEDED_PROTOCOL_TASK_COUNT);
    await expect(page.getByTestId('protocol-save')).toBeDisabled();

    await page.getByTestId(addTestId).click();
    await page.locator('[role="dialog"] .ql-editor').fill('Typed then cancelled');
    await page.getByTestId('modal-cancel').click();

    await expect(page.getByTestId('modal-cancel')).toHaveCount(0);
    await expect(page.getByTestId(addTestId)).toBeVisible();
    await expect(page.getByTestId('protocol-save')).toBeDisabled();

    // Reopening shows the original (empty) text, not the cancelled draft.
    await page.getByTestId(addTestId).click();
    await expect(page.locator('[role="dialog"] .ql-editor')).not.toContainText('Typed then cancelled');
  });
}
