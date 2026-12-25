/**
 * Google Drive API adapter for encrypted database sync
 *
 * Uses the appDataFolder scope for user-owned, app-specific storage.
 * The appDataFolder is hidden from the user and automatically deleted
 * when the app is uninstalled.
 */

import { environment } from '../../../environments/environment';
import { GDriveAuthError, notifyAuthFailure } from './errors';

const DRIVE_API_BASE: string = 'https://www.googleapis.com/drive/v3';
const UPLOAD_API_BASE: string = 'https://www.googleapis.com/upload/drive/v3';

/**
 * Get the environment-specific suffix for filenames
 */
function getEnvSuffix(): string {
    if (environment.appEnv === 'production') return '';
    return `-${environment.appEnv}`;
}

const DB_FILENAME: string = `path-logic-ledger${getEnvSuffix()}.db.enc`;
const LOCK_FILENAME: string = `sync-lock${getEnvSuffix()}.json`;

/**
 * Helper to handle GDrive API response errors
 */
async function handleResponseError(response: Response, defaultMessage: string): Promise<never> {
    let errorMessage = `${defaultMessage}: ${response.status} ${response.statusText}`;
    try {
        const errorData: unknown = await response.json();
        errorMessage += ` - ${JSON.stringify(errorData)}`;
    } catch {
        // Ignore parse error
    }

    if (response.status === 401 || response.status === 403) {
        notifyAuthFailure(response.status);
        throw new GDriveAuthError(errorMessage, response.status);
    }
    throw new Error(errorMessage);
}

export interface ILockStatus {
    clientId: string;
    deviceName: string;
    issuedAt: string;
    expiresAt: string;
    status: 'merging';
}

export interface IDriveFile {
    id: string;
    name: string;
    modifiedTime: string;
}

interface ILockEntry {
    fileId: string;
    lock: ILockStatus | null;
}

/** Timeout for all Drive API requests. Prevents indefinite hangs on stale tokens. */
const DRIVE_REQUEST_TIMEOUT_MS = 10_000;

/**
 * Fetch wrapper for all Google Drive API calls.
 * Applies a hard timeout via AbortController so stale/expired tokens
 * or network issues fail fast instead of hanging the UI indefinitely.
 */
async function driveApiFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const controller = new AbortController();
    const timerId = setTimeout(() => controller.abort(), DRIVE_REQUEST_TIMEOUT_MS);
    try {
        return await fetch(url, { ...init, signal: controller.signal });
    } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') {
            throw new Error(
                `Drive API request timed out after ${DRIVE_REQUEST_TIMEOUT_MS}ms: ${url}`
            );
        }
        throw err;
    } finally {
        clearTimeout(timerId);
    }
}

/**
 * Paginated file listing helper for Drive v3 appDataFolder queries.
 * Iterates through all pages via `nextPageToken`.
 */
async function listAllDriveFiles(
    accessToken: string,
    query: string,
    errorMessage: string,
    fields: string = 'files(id,name,modifiedTime)'
): Promise<Array<IDriveFile>> {
    const allFiles: Array<IDriveFile> = [];
    let pageToken: string | undefined;

    do {
        const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
        const url = `${DRIVE_API_BASE}/files?spaces=appDataFolder&q=${encodeURIComponent(query)}&fields=nextPageToken,${fields}${pageParam}`;
        const response: Response = await driveApiFetch(url, {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        });

        if (!response.ok) {
            await handleResponseError(response, errorMessage);
        }

        const data = (await response.json()) as {
            files?: Array<IDriveFile>;
            nextPageToken?: string;
        };
        if (data.files && Array.isArray(data.files)) {
            allFiles.push(...data.files);
        }
        pageToken = data.nextPageToken;
    } while (pageToken);

    return allFiles;
}

/**
 * Deletes a Drive file and verifies HTTP status (ignoring 404 for idempotency).
 */
async function deleteDriveFileChecked(
    accessToken: string,
    fileId: string,
    errorMessage: string
): Promise<void> {
    const deleteResponse: Response = await driveApiFetch(`${DRIVE_API_BASE}/files/${fileId}`, {
        method: 'DELETE',
        headers: {
            Authorization: `Bearer ${accessToken}`
        }
    });

    if (!deleteResponse.ok && deleteResponse.status !== 404) {
        await handleResponseError(deleteResponse, errorMessage);
    }
}

/**
 * Fetches and parses ALL lock files currently present in appDataFolder.
 */
async function fetchAllLockEntries(accessToken: string): Promise<Array<ILockEntry>> {
    const files = await listAllDriveFiles(
        accessToken,
        `name='${LOCK_FILENAME}'`,
        'Failed to list lock files'
    );

    const entries: Array<ILockEntry> = [];

    for (const file of files) {
        const fileResponse: Response = await driveApiFetch(
            `${DRIVE_API_BASE}/files/${file.id}?alt=media`,
            {
                headers: {
                    Authorization: `Bearer ${accessToken}`
                }
            }
        );

        if (fileResponse.status === 404) {
            // Concurrently deleted by another device — skip
            continue;
        }

        if (!fileResponse.ok) {
            await handleResponseError(fileResponse, 'Failed to download lock');
        }

        try {
            const parsed = (await fileResponse.json()) as ILockStatus;
            if (parsed && typeof parsed === 'object' && typeof parsed.clientId === 'string') {
                entries.push({ fileId: file.id, lock: parsed });
            } else {
                entries.push({ fileId: file.id, lock: null });
            }
        } catch {
            entries.push({ fileId: file.id, lock: null });
        }
    }

    return entries;
}

function isLockActive(lock: ILockStatus, nowMs: number): boolean {
    const expiresMs = new Date(lock.expiresAt).getTime();
    return Number.isFinite(expiresMs) && nowMs < expiresMs;
}

/**
 * Find the encrypted database file in appDataFolder
 */
export async function findDatabaseFile(accessToken: string): Promise<IDriveFile | null> {
    const response: Response = await driveApiFetch(
        `${DRIVE_API_BASE}/files?spaces=appDataFolder&q=name='${DB_FILENAME}'&fields=files(id,name,modifiedTime)`,
        {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        }
    );

    if (!response.ok) {
        await handleResponseError(response, 'Failed to list files');
    }

    const data: { files?: Array<IDriveFile> } = (await response.json()) as {
        files?: Array<IDriveFile>;
    };
    const files = data.files;
    return files && files.length > 0 ? (files[0] ?? null) : null;
}

/**
 * Delete both database and lock files from Drive (Factory Reset)
 */
export async function factoryResetDrive(accessToken: string): Promise<void> {
    const files = await listAllDriveFiles(
        accessToken,
        `(name='${DB_FILENAME}' or name='${LOCK_FILENAME}')`,
        'Failed to list files for reset'
    );

    for (const file of files) {
        await deleteDriveFileChecked(accessToken, file.id, `Failed to delete file: ${file.name}`);
    }
}

/**
 * Download the encrypted database from Drive
 */
export async function downloadDatabase(accessToken: string, fileId: string): Promise<Uint8Array> {
    const response: Response = await driveApiFetch(`${DRIVE_API_BASE}/files/${fileId}?alt=media`, {
        headers: {
            Authorization: `Bearer ${accessToken}`
        }
    });

    if (!response.ok) {
        await handleResponseError(response, 'Failed to download file');
    }

    const arrayBuffer: ArrayBuffer = await response.arrayBuffer();
    return new Uint8Array(arrayBuffer);
}

/**
 * Upload encrypted database to Drive (create or update)
 */
export async function uploadDatabase(
    accessToken: string,
    encryptedData: Uint8Array,
    existingFileId?: string
): Promise<string> {
    const metadata: { name: string; parents?: Array<string> } = {
        name: DB_FILENAME
    };

    if (!existingFileId) {
        metadata.parents = new Array<string>('appDataFolder');
    }

    const form: FormData = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', new Blob([encryptedData as BlobPart]), DB_FILENAME);

    const url: string = existingFileId
        ? `${UPLOAD_API_BASE}/files/${existingFileId}?uploadType=multipart`
        : `${UPLOAD_API_BASE}/files?uploadType=multipart`;

    const method: string = existingFileId ? 'PATCH' : 'POST';

    const response: Response = await driveApiFetch(url, {
        method,
        headers: {
            Authorization: `Bearer ${accessToken}`
        },
        body: form
    });

    if (!response.ok) {
        await handleResponseError(response, 'Failed to upload file');
    }

    const result: { id: string } = (await response.json()) as { id: string };
    return result.id;
}

/**
 * Get current lock status from Drive (inspects all lock files, preferring an active lock)
 */
export async function getLockStatus(accessToken: string): Promise<ILockStatus | null> {
    const entries = await fetchAllLockEntries(accessToken);
    if (entries.length === 0) return null;

    const nowMs = Date.now();
    const validLocks = entries
        .map(e => e.lock)
        .filter((lock): lock is ILockStatus => lock !== null);

    if (validLocks.length === 0) return null;

    const activeLock = validLocks.find(lock => isLockActive(lock, nowMs));
    return activeLock ?? validLocks[0] ?? null;
}

/**
 * Acquire a sync lock on Drive.
 * Checks ALL existing lock files, deletes only expired/self-owned/corrupt locks with status checks,
 * creates our lock file, and verifies no competing active lock exists after the concurrency window.
 */
export async function acquireLock(
    accessToken: string,
    clientId: string,
    deviceName: string,
    verifyDelayMs: number = 500
): Promise<boolean> {
    // 1. Inspect ALL existing lock files
    const existingEntries = await fetchAllLockEntries(accessToken);
    const nowMs = Date.now();

    for (const entry of existingEntries) {
        if (entry.lock && entry.lock.clientId !== clientId && isLockActive(entry.lock, nowMs)) {
            // Another client holds an active (unexpired) lock
            return false;
        }
    }

    // 2. Delete expired, self-owned, or corrupt lock files (checking HTTP status)
    for (const entry of existingEntries) {
        const shouldDelete =
            !entry.lock || entry.lock.clientId === clientId || !isLockActive(entry.lock, nowMs);
        if (shouldDelete) {
            await deleteDriveFileChecked(accessToken, entry.fileId, 'Failed to delete stale lock');
        }
    }

    // 3. Upload new lock
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000); // 5 minute TTL

    const lockStatus: ILockStatus = {
        clientId,
        deviceName,
        issuedAt: now.toISOString(),
        expiresAt: expiresAt.toISOString(),
        status: 'merging'
    };

    const metadata = {
        name: LOCK_FILENAME,
        parents: ['appDataFolder']
    };

    const form: FormData = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', new Blob([JSON.stringify(lockStatus)], { type: 'application/json' }));

    const response: Response = await driveApiFetch(
        `${UPLOAD_API_BASE}/files?uploadType=multipart`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`
            },
            body: form
        }
    );

    if (!response.ok) {
        await handleResponseError(response, 'Failed to create lock');
    }

    // 4. Concurrency Check: Wait and verify ALL active lock files belong only to us
    if (verifyDelayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, verifyDelayMs));
    }
    const verifiedEntries = await fetchAllLockEntries(accessToken);
    const verifyNowMs = Date.now();

    const activeLocks = verifiedEntries
        .map(e => e.lock)
        .filter((lock): lock is ILockStatus => lock !== null && isLockActive(lock, verifyNowMs));

    const hasOwnLock = activeLocks.some(lock => lock.clientId === clientId);
    const hasCompetingLock = activeLocks.some(lock => lock.clientId !== clientId);

    if (!hasOwnLock || hasCompetingLock) {
        // Another device raced with us — clean up our own lock and back off
        if (hasOwnLock) {
            await releaseLock(accessToken, clientId);
        }
        return false;
    }

    return true;
}

/**
 * Release a sync lock on Drive.
 * Inspects ALL lock files and deletes ONLY locks owned by `clientId`.
 */
export async function releaseLock(accessToken: string, clientId: string): Promise<void> {
    const entries = await fetchAllLockEntries(accessToken);

    for (const entry of entries) {
        if (entry.lock?.clientId === clientId) {
            await deleteDriveFileChecked(accessToken, entry.fileId, 'Failed to release lock');
        }
    }
}

/**
 * Forcibly release all locks (manual override)
 */
export async function forceReleaseLock(accessToken: string): Promise<void> {
    const files = await listAllDriveFiles(
        accessToken,
        `name='${LOCK_FILENAME}'`,
        'Failed to list locks for force release'
    );

    for (const file of files) {
        await deleteDriveFileChecked(accessToken, file.id, 'Failed to force release lock');
    }
}

// ── Export Package GDrive Management Functions ──────────────────────────────────────────

const EXPORTS_ROOT_FOLDER_NAME = `Path Logic Exports${getEnvSuffix()}`;

/**
 * Ensures the parent "Path Logic Exports" folder exists in appDataFolder scope and returns its file ID.
 */
export async function ensureExportsParentFolder(accessToken: string): Promise<string> {
    const q = `mimeType='application/vnd.google-apps.folder' and name='${EXPORTS_ROOT_FOLDER_NAME}' and trashed=false and 'appDataFolder' in parents`;
    const folders = await listAllDriveFiles(accessToken, q, 'Failed to find export parent folder');

    if (folders.length > 0 && folders[0]?.id) {
        return folders[0].id;
    }

    // Create root folder in appDataFolder
    const createResponse = await driveApiFetch(`${DRIVE_API_BASE}/files`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            name: EXPORTS_ROOT_FOLDER_NAME,
            mimeType: 'application/vnd.google-apps.folder',
            parents: ['appDataFolder']
        })
    });

    if (!createResponse.ok) {
        await handleResponseError(createResponse, 'Failed to create export parent folder');
    }

    const created = (await createResponse.json()) as { id: string };
    return created.id;
}

/**
 * Creates a unique export package folder (e.g. "20260808" or "20260808_01") inside "Path Logic Exports".
 */
export async function createExportPackageFolder(
    accessToken: string,
    baseFolderName: string
): Promise<{ id: string; name: string }> {
    const parentId = await ensureExportsParentFolder(accessToken);

    // List all existing subfolders across pages to avoid overwriting and compute non-conflicting suffix if needed
    const q = `'${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
    const existingFolders = await listAllDriveFiles(
        accessToken,
        q,
        'Failed to list existing export package folders'
    );

    let finalFolderName = baseFolderName;
    const existingNames = new Set(existingFolders.map(f => f.name));

    if (existingNames.has(baseFolderName)) {
        let counter = 1;
        while (existingNames.has(`${baseFolderName}_${String(counter).padStart(2, '0')}`)) {
            counter++;
        }
        finalFolderName = `${baseFolderName}_${String(counter).padStart(2, '0')}`;
    }

    const createResponse = await driveApiFetch(`${DRIVE_API_BASE}/files`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify({
            name: finalFolderName,
            mimeType: 'application/vnd.google-apps.folder',
            parents: [parentId]
        })
    });

    if (!createResponse.ok) {
        await handleResponseError(createResponse, 'Failed to create export package folder');
    }

    const created = (await createResponse.json()) as { id: string };
    return { id: created.id, name: finalFolderName };
}

/**
 * Lists all export package folders inside "Path Logic Exports" (follows nextPageToken pagination).
 */
export async function listExportPackageFolders(accessToken: string): Promise<Array<IDriveFile>> {
    const parentId = await ensureExportsParentFolder(accessToken);
    const q = `'${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;

    return listAllDriveFiles(accessToken, q, 'Failed to list export package folders');
}

/**
 * Lists all files inside a specific export package folder (follows nextPageToken pagination).
 */
export async function listFilesInPackageFolder(
    accessToken: string,
    folderId: string
): Promise<Array<IDriveFile>> {
    const q = `'${folderId}' in parents and trashed=false`;

    return listAllDriveFiles(accessToken, q, 'Failed to list files in package folder');
}

/**
 * Uploads a text or JSON file into an export package folder.
 */
export async function uploadExportFileToFolder(
    accessToken: string,
    folderId: string,
    name: string,
    mimeType: string,
    content: string
): Promise<IDriveFile> {
    const metadata = {
        name,
        mimeType,
        parents: [folderId]
    };

    const boundary = '-------314159265358979323846';
    const delimiter = `\r\n--${boundary}\r\n`;
    const closeDelimiter = `\r\n--${boundary}--`;

    const multipartRequestBody =
        delimiter +
        'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
        JSON.stringify(metadata) +
        delimiter +
        `Content-Type: ${mimeType}\r\n\r\n` +
        content +
        closeDelimiter;

    const response = await driveApiFetch(
        `${UPLOAD_API_BASE}/files?uploadType=multipart&spaces=appDataFolder`,
        {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': `multipart/related; boundary=${boundary}`
            },
            body: multipartRequestBody
        }
    );

    if (!response.ok) {
        await handleResponseError(response, `Failed to upload export file ${name}`);
    }

    return (await response.json()) as IDriveFile;
}

/**
 * Downloads file text content by file ID.
 */
export async function downloadExportFileContent(
    accessToken: string,
    fileId: string
): Promise<string> {
    const response = await driveApiFetch(`${DRIVE_API_BASE}/files/${fileId}?alt=media`, {
        headers: { Authorization: `Bearer ${accessToken}` }
    });

    if (!response.ok) {
        await handleResponseError(response, `Failed to download file content ${fileId}`);
    }

    return await response.text();
}

/**
 * Deletes an export package folder (and all files inside it) by folder ID.
 */
export async function deleteExportPackageFolder(
    accessToken: string,
    folderId: string
): Promise<void> {
    await deleteDriveFileChecked(
        accessToken,
        folderId,
        `Failed to delete export folder ${folderId}`
    );
}
