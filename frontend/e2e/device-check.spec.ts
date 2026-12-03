import { test, expect, devices, type Page } from '@playwright/test';

// The smartphone check (ParticipantInterfacePage + DeviceCheckScreen) in a
// real browser. One seeded participant per test, so none resumes another's
// session (backend/scripts/seed/e2e_participant_seed.sql):
//   e2e4…, e2e5… -> protocol 1, which opens on the Welcome screen
//   e2e6…        -> protocol 2 (SDMT only), which opens straight on SDMT
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

// Opens the link; returns the progress events sent so far, by action
async function open(page: Page, token: string) {
  const events: any[] = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/sessions/progress')) {
      const event = request.postDataJSON()?.event;
      if (event) events.push(event);
    }
  });
  await page.goto(`/#/participant/${token}`);
  await page.waitForURL(/#\/participant\/interface$/, { timeout: 20_000 });
  return (action: string) => events.filter((e) => e.action === action);
}

async function passWelcome(page: Page) {
  await page.getByText('Welcome to neuroSHARE Remote').waitFor({ timeout: 10_000 });
  await page.locator('.btn-next').click();
}

test.describe('on a phone', () => {
  // defaultBrowserType can't be set inside a describe (it would need a new worker)
  const { defaultBrowserType: _, ...pixel7 } = devices['Pixel 7'];
  test.use(pixel7);

  test('not asked; logged as a phone', async ({ page }) => {
    const progress = await open(page, 'e2e4e2e4e2e4e2e4e2e4e2e4e2e4e2e4');
    await passWelcome(page);

    await expect(button(page, '32')).toBeVisible();
    await expect(page.locator('.device-check')).toHaveCount(0);
    expect(progress('device_check')[0]).toMatchObject({ kind: 'phone', pointer: 'coarse', screenShortSide: 412 });
  });
});

test.describe('on a computer', () => {
  test('asked after the Welcome screen; No shows the QR code, Yes continues', async ({ page }) => {
    const progress = await open(page, 'e2e5e2e5e2e5e2e5e2e5e2e5e2e5e2e5');
    await passWelcome(page);

    const screen = page.locator('.device-check');
    await expect(screen).toContainText('It seems you opened this study on a computer');
    expect(progress('device_check')[0]).toMatchObject({ kind: 'computer', pointer: 'fine', alreadyConfirmed: false });

    await button(page, 'No').click();
    await expect(screen).toContainText('Scan this QR code with your phone');
    await expect(screen.getByRole('img', { name: 'QR code with the link to the study' })).toBeVisible();

    await button(page, 'Back').click();
    await button(page, 'Yes').click();

    await expect(button(page, '32')).toBeVisible();
    await expect.poll(() => progress('device_check_answered').map((e) => e.onPhone)).toEqual([false, true]);
  });

  test('page opening on a task: the task starts only after Yes', async ({ page }) => {
    await open(page, 'e2e6e2e6e2e6e2e6e2e6e2e6e2e6e2e6');

    await expect(page.locator('.device-check')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Symbol matching task')).toHaveCount(0); // SDMT's demo, shown when it starts

    await button(page, 'Yes').click();

    await expect(page.getByText('Symbol matching task')).toBeVisible();
    await button(page, 'Ok').click();
    await expect(page.locator('.btn-start')).toBeVisible();
  });
});
