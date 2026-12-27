import console from 'node:console';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const LOCAL_PORTS_PATH = path.join(REPO_ROOT, 'ports.json');
const AI_PORT_OFFSET = 300;

const ROLE_RANGES = {
    frontend: { min: 4300, max: 4399, aiMin: 4600, aiMax: 4699 },
    storybook: { min: 4400, max: 4499, aiMin: 4700, aiMax: 4799 },
    e2e: { min: 4500, max: 4599, aiMin: 4800, aiMax: 4899 },
    backend: { min: 5000, max: 5099, aiMin: null, aiMax: null }
};

const SKIP_DIRS = new Set(['.git', 'node_modules']);

/**
 * Checks whether a value is a non-null plain object.
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads and parses a JSON file.
 * @param {string} filePath
 * @returns {unknown}
 */
function readJsonFile(filePath) {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

/**
 * Registers a port allocation and records any collision error.
 * @param {Map<number, string>} seen
 * @param {number} port
 * @param {string} label
 * @param {string[]} errors
 */
function recordPort(seen, port, label, errors) {
    const existing = seen.get(port);
    if (existing) {
        errors.push(`Port collision on ${port}: ${existing} conflicts with ${label}`);
        return;
    }
    seen.set(port, label);
}

/**
 * Validates a single app entry from ports.json.
 * @param {string} project
 * @param {string} appName
 * @param {unknown} entry
 * @param {Map<number, string>} seen
 * @param {string[]} errors
 */
function validateAppEntry(project, appName, entry, seen, errors) {
    if (!isRecord(entry)) {
        errors.push(`${project}.${appName}: entry must be an object`);
        return;
    }

    const role = entry.role;
    if (typeof role !== 'string' || !Object.hasOwn(ROLE_RANGES, role)) {
        errors.push(`${project}.${appName}: invalid role "${String(role)}"`);
        return;
    }

    const range = ROLE_RANGES[role];
    const port = entry.port;
    if (!Number.isInteger(port) || port < range.min || port > range.max) {
        errors.push(
            `${project}.${appName}: port ${String(port)} must be an integer in ${range.min}-${range.max} for role "${role}"`
        );
        return;
    }

    recordPort(seen, port, `${project}/${appName} (${role})`, errors);

    if (range.aiMin === null || range.aiMax === null) {
        return;
    }

    const aiPort = entry.aiPort;
    if (!Number.isInteger(aiPort) || aiPort < range.aiMin || aiPort > range.aiMax) {
        errors.push(
            `${project}.${appName}: aiPort ${String(aiPort)} must be an integer in ${range.aiMin}-${range.aiMax} for role "${role}"`
        );
        return;
    }

    if (aiPort !== port + AI_PORT_OFFSET) {
        errors.push(
            `${project}.${appName}: aiPort ${aiPort} must equal port + ${AI_PORT_OFFSET} (${port + AI_PORT_OFFSET})`
        );
        return;
    }

    recordPort(seen, aiPort, `${project}/${appName} (${role}, AI)`, errors);
}

/**
 * Validates a single ports.json file.
 * @param {string} filePath
 * @param {Map<number, string>} globalSeen
 * @param {string[]} errors
 * @returns {number} Number of app entries checked
 */
function validatePortsFile(filePath, globalSeen, errors) {
    let raw;
    try {
        raw = readJsonFile(filePath);
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        errors.push(`${filePath}: failed to parse JSON (${message})`);
        return 0;
    }

    if (!isRecord(raw) || typeof raw.project !== 'string' || raw.project.trim().length === 0) {
        errors.push(`${filePath}: "project" must be a non-empty string`);
        return 0;
    }

    if (!isRecord(raw.apps) || Object.keys(raw.apps).length === 0) {
        errors.push(`${filePath}: "apps" must be a non-empty object`);
        return 0;
    }

    const project = raw.project.trim();
    const entries = Object.entries(raw.apps);
    for (const [appName, entry] of entries) {
        validateAppEntry(project, appName, entry, globalSeen, errors);
    }
    return entries.length;
}

/**
 * Finds sibling ports.json files across projectsDir.
 * @param {string} projectsDir
 * @param {string} currentFile
 * @returns {string[]}
 */
function findPortsFiles(projectsDir, currentFile) {
    const files = [currentFile];
    if (!fs.existsSync(projectsDir)) {
        return files;
    }

    const resolvedCurrent = path.resolve(currentFile);
    for (const dirent of fs.readdirSync(projectsDir, { withFileTypes: true })) {
        if (!dirent.isDirectory() || SKIP_DIRS.has(dirent.name)) {
            continue;
        }
        const candidate = path.join(projectsDir, dirent.name, 'ports.json');
        if (fs.existsSync(candidate) && path.resolve(candidate) !== resolvedCurrent) {
            files.push(candidate);
        }
    }
    return files;
}

function main() {
    if (!fs.existsSync(LOCAL_PORTS_PATH)) {
        console.error(`Missing ports.json at ${LOCAL_PORTS_PATH}`);
        process.exit(1);
    }

    const projectsDir = process.env.PROJECTS_DIR
        ? path.resolve(process.env.PROJECTS_DIR)
        : path.resolve(REPO_ROOT, '..');
    const portsFiles = findPortsFiles(projectsDir, LOCAL_PORTS_PATH);

    const globalSeen = new Map();
    const errors = [];
    let appCount = 0;

    for (const filePath of portsFiles) {
        appCount += validatePortsFile(filePath, globalSeen, errors);
    }

    if (errors.length > 0) {
        console.error('Port verification failed:');
        for (const error of errors) {
            console.error(`  - ${error}`);
        }
        process.exit(1);
    }

    console.log(
        `Port verification passed: ${appCount} app(s) across ${portsFiles.length} repo(s), ${globalSeen.size} unique port(s).`
    );
}

main();
