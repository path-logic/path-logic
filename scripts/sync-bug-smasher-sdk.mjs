/* global process, console */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const SOURCE_BUNDLE = process.env['BUG_SMASHER_SDK_BUNDLE'];
const TARGET_BUNDLE = path.join(
    REPO_ROOT,
    'vendor',
    'bug-smasher-web-sdk',
    'bug-smasher-web-sdk.mjs'
);

if (!SOURCE_BUNDLE) {
    console.error(
        'BUG_SMASHER_SDK_BUNDLE is not set. Point it to the built bug-smasher-web-sdk.mjs bundle.'
    );
    process.exit(1);
}

if (!fs.existsSync(SOURCE_BUNDLE)) {
    console.error(`Source bundle not found at ${SOURCE_BUNDLE}.`);
    process.exit(1);
}

fs.mkdirSync(path.dirname(TARGET_BUNDLE), { recursive: true });
fs.copyFileSync(SOURCE_BUNDLE, TARGET_BUNDLE);
console.log(`Synced Bug Smasher Web SDK bundle -> ${TARGET_BUNDLE}`);
