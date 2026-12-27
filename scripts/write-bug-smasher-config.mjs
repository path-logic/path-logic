/* global process, console */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const ENV_LOCAL_PATH = path.join(REPO_ROOT, '.env.local');
const CONFIG_OUTPUT_PATH = path.join(REPO_ROOT, 'app', 'public', 'bug-smasher-config.json');

function loadDotEnvFile(filePath) {
    const vars = {};
    if (!fs.existsSync(filePath)) {
        return vars;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) {
            continue;
        }
        const eqIdx = line.indexOf('=');
        if (eqIdx <= 0) {
            continue;
        }
        const key = line.slice(0, eqIdx).trim();
        let value = line.slice(eqIdx + 1).trim();
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1);
        }
        vars[key] = value;
    }
    return vars;
}

const fileEnv = loadDotEnvFile(ENV_LOCAL_PATH);

function readEnv(key) {
    const processValue = process.env[key];
    if (typeof processValue === 'string' && processValue.trim().length > 0) {
        return processValue.trim();
    }
    const fileValue = fileEnv[key];
    if (typeof fileValue === 'string' && fileValue.trim().length > 0) {
        return fileValue.trim();
    }
    return undefined;
}

if (readEnv('BUG_SMASHER_ENABLED') === 'false') {
    if (fs.existsSync(CONFIG_OUTPUT_PATH)) {
        fs.unlinkSync(CONFIG_OUTPUT_PATH);
    }
    console.log('Bug Smasher config disabled (BUG_SMASHER_ENABLED=false).');
    process.exit(0);
}

const endpoint = readEnv('BUG_SMASHER_ENDPOINT');
const ingestKey = readEnv('BUG_SMASHER_INGEST_KEY');

if (!endpoint || !ingestKey) {
    if (fs.existsSync(CONFIG_OUTPUT_PATH)) {
        console.log('Using existing app/public/bug-smasher-config.json.');
    } else {
        console.log(
            'Bug Smasher env vars not set and no config file present; leaving widget dormant.'
        );
    }
    process.exit(0);
}

if (!endpoint.startsWith('http://') && !endpoint.startsWith('https://')) {
    console.error(`Invalid BUG_SMASHER_ENDPOINT scheme: ${endpoint}`);
    process.exit(1);
}

const bundleUrl = readEnv('BUG_SMASHER_BUNDLE_URL');
if (
    bundleUrl &&
    !bundleUrl.startsWith('http://') &&
    !bundleUrl.startsWith('https://') &&
    !bundleUrl.startsWith('/')
) {
    console.error(`Invalid BUG_SMASHER_BUNDLE_URL: ${bundleUrl}`);
    process.exit(1);
}

const dashboardUrl = readEnv('BUG_SMASHER_DASHBOARD_URL');
if (dashboardUrl && !dashboardUrl.startsWith('http://') && !dashboardUrl.startsWith('https://')) {
    console.error(`Invalid BUG_SMASHER_DASHBOARD_URL scheme: ${dashboardUrl}`);
    process.exit(1);
}

const normalizedEndpoint = endpoint.replace(/\/+$/, '').replace(/\/api\/v1\/ingest\/bugs$/i, '');

const config = {
    enabled: true,
    endpoint: normalizedEndpoint,
    ...(bundleUrl ? { bundleUrl } : {}),
    ...(dashboardUrl ? { dashboardUrl: dashboardUrl.replace(/\/+$/, '') } : {}),
    projectId: readEnv('BUG_SMASHER_PROJECT_ID'),
    ingestKey,
    appVersion: readEnv('BUG_SMASHER_APP_VERSION') ?? '0.1.0',
    corner: readEnv('BUG_SMASHER_CORNER') ?? 'bottom_right',
    theme: readEnv('BUG_SMASHER_THEME') ?? 'auto',
    hotkey: readEnv('BUG_SMASHER_HOTKEY') ?? 'Alt+Shift+B',
    label: readEnv('BUG_SMASHER_LABEL') ?? 'Report Bug'
};

fs.mkdirSync(path.dirname(CONFIG_OUTPUT_PATH), { recursive: true });
fs.writeFileSync(CONFIG_OUTPUT_PATH, `${JSON.stringify(config, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600
});
fs.chmodSync(CONFIG_OUTPUT_PATH, 0o600);
console.log(`Wrote app/public/bug-smasher-config.json (endpoint=${config.endpoint}).`);
