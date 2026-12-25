/**
 * Local Persistence Adapter — PRIMARY storage layer.
 *
 * IndexedDB is the primary, always-available data store in Path Logic.
 * Google Drive is the background cloud sync layer.
 *
 * All snapshots and sync timestamps are scoped by `appEnv` and `userId`
 * so switching accounts on a shared browser never collides.
 */

import { environment } from '../../../environments/environment';

const DB_NAME: string = `PathLogicLocalCache-${environment.appEnv}`;
const STORE_NAME = 'backups';
const SNAPSHOT_KEY_PREFIX = 'ledger_snapshot_v2';
const CLIENT_ID_KEY = 'path_logic_client_id';
const LAST_DRIVE_SYNC_KEY_PREFIX = `pl_last_drive_sync_${environment.appEnv}`;
const DB_VERSION = 2;

// ── Types ─────────────────────────────────────────────────────────────────────

export interface ILocalSnapshot {
    /** AES-GCM v2 encrypted SQLite binary (same format as Drive blob) */
    encryptedData: Uint8Array;
    /** Unix timestamp (ms) of the last local commit */
    version: number;
    /** Stable random client/device identifier, persisted in localStorage */
    deviceId: string;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function snapshotKey(userId?: string): string {
    return userId ? `${SNAPSHOT_KEY_PREFIX}_${userId}` : SNAPSHOT_KEY_PREFIX;
}

function lastSyncKey(userId?: string): string {
    return userId ? `${LAST_DRIVE_SYNC_KEY_PREFIX}_${userId}` : LAST_DRIVE_SYNC_KEY_PREFIX;
}

function getOrCreateDeviceId(): string {
    try {
        let id = localStorage.getItem(CLIENT_ID_KEY);
        if (!id) {
            id =
                typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                    ? crypto.randomUUID()
                    : `dev-${Date.now()}-${Math.random().toString(36).substring(2, 10)}`;
            localStorage.setItem(CLIENT_ID_KEY, id);
        }
        return id;
    } catch {
        return 'unknown-device';
    }
}

// ── IndexedDB helpers ─────────────────────────────────────────────────────────

async function openDB(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = (event: IDBVersionChangeEvent): void => {
            const db = (event.target as IDBOpenDBRequest).result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME);
            }
        };

        request.onsuccess = (): void => resolve(request.result);
        request.onerror = (): void => reject(request.error as Error);
    });
}

// ── Primary API ───────────────────────────────────────────────────────────────

/**
 * Save an encrypted snapshot to IndexedDB scoped to `userId`.
 * Resolves only after the transaction commits (`tx.oncomplete`) and closes the handle.
 */
export async function saveLocalSnapshot(
    encryptedData: Uint8Array,
    version: number = Date.now(),
    userId?: string
): Promise<void> {
    const db = await openDB();
    try {
        const snapshot: ILocalSnapshot = {
            encryptedData,
            version,
            deviceId: getOrCreateDeviceId()
        };
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            store.put(snapshot, snapshotKey(userId));
            tx.oncomplete = (): void => resolve();
            tx.onerror = (): void => reject(tx.error ?? new Error('IndexedDB write failed'));
            tx.onabort = (): void => reject(tx.error ?? new Error('IndexedDB write aborted'));
        });
    } catch (error) {
        console.error('[LocalPersistence] Failed to save snapshot:', error);
        throw error;
    } finally {
        db.close();
    }
}

/**
 * Load the snapshot from IndexedDB scoped to `userId`.
 * Returns null if no local data exists (new device / first install).
 */
export async function loadLocalSnapshot(userId?: string): Promise<ILocalSnapshot | null> {
    const db = await openDB();
    try {
        return await new Promise<ILocalSnapshot | null>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readonly');
            const store = tx.objectStore(STORE_NAME);
            const req = store.get(snapshotKey(userId));

            req.onsuccess = (): void => {
                const result: unknown = req.result;
                if (
                    result &&
                    typeof result === 'object' &&
                    'encryptedData' in result &&
                    'version' in result &&
                    result.encryptedData instanceof Uint8Array
                ) {
                    resolve(result as ILocalSnapshot);
                } else {
                    resolve(null);
                }
            };
            req.onerror = (): void => reject(req.error ?? new Error('IndexedDB read failed'));
        });
    } catch (error) {
        console.error('[LocalPersistence] Failed to load snapshot:', error);
        return null;
    } finally {
        db.close();
    }
}

/**
 * Returns the version timestamp of the local snapshot, or 0 if none exists.
 */
export async function getLocalVersion(userId?: string): Promise<number> {
    const snapshot = await loadLocalSnapshot(userId);
    return snapshot?.version ?? 0;
}

/**
 * Clear the stored snapshot for `userId` (or all snapshots when omitted).
 */
export async function clearLocalSnapshot(userId?: string): Promise<void> {
    const db = await openDB();
    try {
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction(STORE_NAME, 'readwrite');
            const store = tx.objectStore(STORE_NAME);
            if (userId) {
                store.delete(snapshotKey(userId));
            } else {
                store.clear();
            }
            tx.oncomplete = (): void => resolve();
            tx.onerror = (): void => reject(tx.error ?? new Error('IndexedDB delete failed'));
            tx.onabort = (): void => reject(tx.error ?? new Error('IndexedDB delete aborted'));
        });
    } catch (error) {
        console.warn('[LocalPersistence] Failed to clear snapshot:', error);
    } finally {
        db.close();
    }
}

// ── Drive sync timestamp ──────────────────────────────────────────────────────

/**
 * Persists the timestamp of the last successful Drive sync scoped by `appEnv` and `userId`.
 */
export function saveLastDriveSyncTime(timeMs: number, userId?: string): void {
    try {
        localStorage.setItem(lastSyncKey(userId), String(timeMs));
    } catch {
        // localStorage may be blocked in private browsing — non-fatal
    }
}

/**
 * Returns the timestamp of the last successful Drive sync, or 0 if never synced.
 */
export function getLastDriveSyncTime(userId?: string): number {
    try {
        return parseInt(localStorage.getItem(lastSyncKey(userId)) ?? '0', 10) || 0;
    } catch {
        return 0;
    }
}

/**
 * Clears the stored Drive sync timestamp for `userId` (used on sign-out).
 */
export function clearLastDriveSyncTime(userId?: string): void {
    try {
        localStorage.removeItem(lastSyncKey(userId));
    } catch {
        // Non-fatal
    }
}
