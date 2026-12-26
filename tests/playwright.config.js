import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const system = '/usr/bin/chromium';
export default defineConfig({
  workers: 1,
  use: {
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH ||
        (!process.env.CI && existsSync(system) ? system : undefined),
    },
  },
});
