import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
const executablePath = process.env.CRAFTLOG_TEST_BROWSER || (existsSync(edge) ? edge : undefined)
export default defineConfig({
  testDir: 'tests/browser',
  outputDir: 'output/playwright',
  fullyParallel: true,
  use: { baseURL: 'http://127.0.0.1:4177/CraftLog/', launchOptions: { executablePath }, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'android-viewport', use: { ...devices['Pixel 7'] } },
  ],
  webServer: { command: 'npm run preview -- --host 127.0.0.1 --port 4177 --strictPort', url: 'http://127.0.0.1:4177/CraftLog/' },
})
