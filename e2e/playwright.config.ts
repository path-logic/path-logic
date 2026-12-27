import { defineConfig, devices, type PlaywrightTestConfig } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';

// Apply WSL2 Ubuntu 24.04 compatibility preload only when the local library exists
const wslLibBlkid = path.join(__dirname, 'lib', 'libblkid.so.1');
if (fs.existsSync(wslLibBlkid)) {
    process.env['LD_PRELOAD'] = wslLibBlkid;
}

// Disable SSL validation for local self-signed certificate pings
process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0';

const useAiPort = Boolean(process.env['AI_PORT_MODE'] || process.env['AGENT']);
const e2ePort = process.env['PORT'] || (useAiPort ? '4800' : '4500');
// For CI, you may want to set BASE_URL to the deployed application.
const baseURL = process.env['BASE_URL'] || `https://127.0.0.1:${e2ePort}`;

// Use extracted local Chrome when present (WSL2), otherwise fall back to Playwright's bundled Chromium
const localChromePath = path.join(
    __dirname,
    'chrome-extracted',
    'opt',
    'google',
    'chrome',
    'google-chrome'
);
const launchOptions = fs.existsSync(localChromePath) ? { executablePath: localChromePath } : {};

const getReporter = () => {
    if (process.env['CI']) {
        return 'line';
    }
    if (process.env['AGENT']) {
        return 'json';
    }
    return 'html';
};

const config: PlaywrightTestConfig = {
    testDir: './src',
    outputDir: '../dist/.playwright/e2e/test-results',
    reporter: getReporter(),
    timeout: 30000,
    fullyParallel: true,
    forbidOnly: !!process.env['CI'],
    retries: process.env['CI'] ? 2 : 0,
    use: {
        baseURL,
        ignoreHTTPSErrors: true,
        /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
        trace: 'on-first-retry'
    },
    webServer: {
        command: `npx ng serve --configuration=e2e --port=${e2ePort} --host=127.0.0.1`,
        url: `https://127.0.0.1:${e2ePort}`,
        ignoreHTTPSErrors: true,
        reuseExistingServer: !process.env['CI'],
        timeout: 120_000, // Allow 2 min for Angular build + serve
        cwd: path.resolve(__dirname, '..'),
        env: {
            NG_CLI_ANALYTICS: 'false'
        }
    },
    projects: [
        {
            name: 'chrome',
            use: {
                ...devices['Desktop Chrome'],
                launchOptions
            }
        },
        {
            name: 'pixel-5',
            use: {
                ...devices['Pixel 5'],
                viewport: { width: 393, height: 851 },
                launchOptions
            }
        },
        {
            name: 'pixel-7-pro',
            use: {
                ...devices['Pixel 7'],
                viewport: { width: 412, height: 892 },
                launchOptions
            }
        },
        {
            name: 'pixel-11-pro-xl',
            use: {
                viewport: { width: 448, height: 1008 },
                deviceScaleFactor: 3,
                isMobile: true,
                hasTouch: true,
                launchOptions
            }
        },
        {
            name: 'chromebook-cx34-portrait',
            use: {
                viewport: { width: 1080, height: 1920 },
                deviceScaleFactor: 1,
                isMobile: false,
                hasTouch: true,
                launchOptions
            }
        }
    ]
};

if (process.env['CI']) {
    config.workers = 1;
}

export default defineConfig(config);
