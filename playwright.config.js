import { defineConfig, devices } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4173';
const signaling = 'http://127.0.0.1:3199';
export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.pw.js',
  forbidOnly: !!process.env.CI,
  timeout: 60000,
  expect: { timeout: 12000 },
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL, colorScheme: 'dark', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'android', use: { ...devices['Pixel 7'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['iPhone 13'] } }
  ],
  webServer: [
    {
      command: 'node server/index.js',
      env: { PORT: '3199', HOST: '127.0.0.1', CORS_ORIGIN: baseURL, NODE_ENV: 'production' },
      url: signaling + '/healthz'
    },
    {
      command: 'npm run build -- --outDir dist-test && npm run preview -- --outDir dist-test --host 127.0.0.1 --port 4173 --strictPort',
      env: { VITE_SIGNALING_URL: signaling },
      url: baseURL
    }
  ]
});
