import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:4187';
export default defineConfig({
  forbidOnly: !!process.env.CI,
  projects: [
    { name: "desktop" },
    { name: "compact-dark", use: { viewport: { width: 390, height: 640 }, colorScheme: "dark" } },
  ],
  use: { baseURL },
  expect: { timeout: 3500 },
  webServer: {
    command: 'vite build && vite preview --host 127.0.0.1 --port 4187 --strictPort',
    url: baseURL,
  },
});
