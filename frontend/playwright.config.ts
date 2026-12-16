import { defineConfig, devices } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRONTEND_URL = 'https://localhost:5183';
const BACKEND_URL = 'http://localhost:3001';
const BACKEND_DIR = path.resolve(__dirname, '../backend');

// A real, clear speech sample (existing task-illustration asset) fed to
// getUserMedia in place of a live microphone, so MicCheck's SNR calculation
// sees genuine speech instead of Chromium's default synthetic tone.
// Must be a WAV (Chromium's fake capture only reads WAV) -- this is the only
// speech asset in public/ stored as one.
const FAKE_AUDIO_FILE = path.resolve(__dirname, 'public/audio/illustrations/en/retelling_redRidingHood.wav');

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['html', { open: 'never' }]],
  use: {
    baseURL: FRONTEND_URL,
    ignoreHTTPSErrors: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    permissions: ['microphone', 'camera'],
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: {
          args: [
            '--use-fake-device-for-media-stream',
            '--use-fake-ui-for-media-stream',
            `--use-file-for-fake-audio-capture=${FAKE_AUDIO_FILE}`,
          ],
        },
      },
    },
  ],
  webServer: [
    {
      // Resets + reseeds the disposable E2E database (backend/.env.test),
      // then starts the backend against it. Never points at the real dev DB.
      command: 'npm run db:test:reset && npm run start:test',
      cwd: BACKEND_DIR,
      url: `${BACKEND_URL}/test`,
      // The whole suite logs in from one address within the login limiter's
      // 15-minute window, more often than the production limit of 10 allows
      // (backend/src/middleware/rateLimiter.js). admin-rate-limit.spec.ts
      // still proves limiting works, on the separately limited auth routes.
      // APP_BASE_URL: email links are built from it, and admin creation and
      // forgot-password refuse to run without it (backend/src/utils/appBaseUrl.js).
      env: { LOGIN_RATE_LIMIT: '1000', APP_BASE_URL: FRONTEND_URL },
      reuseExistingServer: false,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
    {
      command: 'npm run dev:e2e',
      cwd: __dirname,
      url: FRONTEND_URL,
      reuseExistingServer: false,
      ignoreHTTPSErrors: true,
      timeout: 60_000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],
});
