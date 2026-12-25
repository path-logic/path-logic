import type { WritableSignal } from '@angular/core';
import { inject, Injectable, signal } from '@angular/core';
import type { Database } from 'sql.js';

import {
    decryptDatabase,
    encryptDatabase,
    VaultCryptoError,
    VaultCryptoErrorCode
} from '../../lib/crypto/encryption';
import { GDriveAuthError } from '../../lib/storage/errors';
import {
    acquireLock,
    downloadDatabase,
    findDatabaseFile,
    forceReleaseLock,
    getLockStatus,
    type IDriveFile,
    releaseLock,
    uploadDatabase
} from '../../lib/storage/GoogleDriveAdapter';
import {
    getLastDriveSyncTime,
    loadLocalSnapshot,
    saveLastDriveSyncTime,
    saveLocalSnapshot
} from '../../lib/storage/LocalPersistenceAdapter';
import { getClientId, getDb, runMaintenanceForDb } from '../../lib/storage/SQLiteAdapter';
import type { IMergeResult } from '../../lib/sync/MergeEngine';
import { SQLiteMergeEngine } from '../../lib/sync/MergeEngine';
import { AuthService } from '../auth/auth.service';
import { LedgerStore } from '../ledger-store/ledger.store';
import { PostHogService } from '../posthog/posthog.service';

interface ISyncStatus {
    inProgress: boolean;
    lastSyncTime: number;
}

const SYNC_DEBOUNCE_MS: number = 2000;

/**
 * SyncService — Local-First Architecture
 *
 * IndexedDB is the primary data store. Google Drive is the background
 * cloud backup. The app is always instantly usable from local storage.
 *
 * ## Startup sequence (called from AppComponent):
 *
 *   1. initFromLocal(userId)
 *      → Load IndexedDB snapshot → decrypt → SQL.js → app is usable
 *      → Returns true if local data existed and initialized, false otherwise
 *
 *   2a. If local data existed:
 *      → syncFromDrive() runs in the BACKGROUND (no await)
 *      → Downloads Drive version, compares timestamps
 *      → If Drive is newer: acquire lock + migrate remote DB + merge + update IndexedDB
 *      → If local is newer: upload local to Drive
 *
 *   2b. If NO local data (new device):
 *      → syncFromDrive() runs with await (blocking)
 *      → Shows "Syncing your Ledger" screen
 *      → Downloads Drive data, writes to IndexedDB, app becomes usable
 *
 * ## Write path (every mutation):
 *   LedgerStore.mutate() → SQL.js → commitToLocal() (IndexedDB, immediate)
 *                        → isDirty = true → auto-save → saveToDrive() (background)
 */
@Injectable({ providedIn: 'root' })
export class SyncService {
    private syncInProgress: boolean = false;
    private pendingFollowUpSync: boolean = false;
    private lastSyncTime: number = 0;

    readonly isSyncing: WritableSignal<boolean> = signal<boolean>(false);

    private readonly ledgerStore: LedgerStore = inject(LedgerStore);
    private readonly authService: AuthService = inject(AuthService);
    private readonly posthogService: PostHogService = inject(PostHogService);

    // ── Startup: Step 1 — Load from IndexedDB ────────────────────────────────

    /**
     * Load the local IndexedDB snapshot and hydrate the store.
     * This is always the FIRST step on startup — instant, no network.
     *
     * Sets userId on the LedgerStore so commitToLocal() can encrypt.
     *
     * @returns true if local data was found AND successfully initialized the store, false otherwise.
     */
    async initFromLocal(userId: string): Promise<boolean> {
        this.ledgerStore.userId = userId;
        this.ledgerStore.isLoading.set(true);

        try {
            const snapshot = await loadLocalSnapshot(userId);

            if (snapshot) {
                const passphrase = this.requirePassphrase();
                const decrypted = await decryptDatabase(snapshot.encryptedData, passphrase);
                await this.ledgerStore.loadFromEncryptedData(decrypted);
                if (!this.ledgerStore.isInitialized()) {
                    console.error('[Sync] Local snapshot failed to initialize LedgerStore.');
                    return false;
                }
                this.ledgerStore.hasLocalFallback.set(true);
                console.info(
                    `[Sync] Loaded local snapshot (version: ${new Date(snapshot.version).toISOString()})`
                );
                return true;
            } else {
                console.info('[Sync] No local snapshot — new device or first install.');
                return false;
            }
        } catch (err: unknown) {
            console.error('[Sync] Failed to load local snapshot:', err);
            return false;
        } finally {
            this.ledgerStore.isLoading.set(false);
        }
    }

    // ── Startup: Step 2 — Background Drive sync ───────────────────────────────

    /**
     * Background Drive sync — compares local version with Drive and
     * reconciles differences. Safe to call without await after initFromLocal().
     *
     * If no Drive token is available, sets authError and returns.
     * The sync-pending banner will prompt the user to re-authenticate.
     */
    async syncFromDrive(): Promise<void> {
        const accessToken = this.authService.accessToken();
        const userId = this.authService.userId();

        if (!accessToken || !userId) {
            // No Drive token — local-only mode
            this.ledgerStore.authError.set(true);
            this.ledgerStore.syncStatus.set('pending-local');

            // Ensure the DB is initialized even without Drive
            if (!this.ledgerStore.isInitialized()) {
                await this.ledgerStore.initialize();
            }
            return;
        }

        if (this.syncInProgress) {
            return;
        }

        this.syncInProgress = true;
        this.isSyncing.set(true);
        let syncSucceeded = false;

        try {
            const driveFile: IDriveFile | null = await findDatabaseFile(accessToken);

            if (!driveFile) {
                // No Drive file — this is a fresh install or Drive was cleared.
                // Upload local state (if any) or just mark as synced.
                if (this.ledgerStore.isInitialized()) {
                    await this.uploadToDrive(accessToken, userId, null);
                } else {
                    // Truly fresh start — no local AND no Drive
                    await this.ledgerStore.initialize();
                    this.ledgerStore.syncStatus.set('synced');
                    this.posthogService.posthog.capture('data_loaded_from_drive', {
                        source: 'fresh_start',
                        is_returning_user: false
                    });
                }
                syncSucceeded = true;
                return;
            }

            // Drive file exists — compare timestamps against the last successful Drive sync time on this device
            const lastSyncTime = getLastDriveSyncTime(userId);
            const driveModifiedMs = new Date(driveFile.modifiedTime ?? 0).getTime();

            if (driveModifiedMs > lastSyncTime || !this.ledgerStore.isInitialized()) {
                // Drive is newer than our last sync timestamp (or new device) — download, decrypt, merge
                syncSucceeded = await this.downloadAndMerge(accessToken, userId, driveFile);
            } else {
                // Local is up to date with or newer than Drive — upload if dirty
                if (this.ledgerStore.isDirty()) {
                    await this.uploadToDrive(accessToken, userId, driveFile.id);
                } else {
                    this.ledgerStore.syncStatus.set('synced');
                }
                syncSucceeded = true;
            }
        } catch (error: unknown) {
            if (error instanceof GDriveAuthError) {
                this.ledgerStore.authError.set(true);
                this.ledgerStore.syncStatus.set('pending-local');
            } else {
                console.error('[Sync] syncFromDrive failed:', error);
                this.ledgerStore.syncStatus.set('error');
                this.ledgerStore.syncError.set(
                    error instanceof Error ? error.message : 'Unknown sync error'
                );
            }
        } finally {
            const shouldFollowUp =
                this.pendingFollowUpSync &&
                syncSucceeded &&
                this.ledgerStore.syncConflicts().length === 0;
            this.pendingFollowUpSync = false;
            this.syncInProgress = false;
            this.isSyncing.set(false);
            if (shouldFollowUp) {
                void this.saveToDrive(true);
            }
        }
    }

    // ── Mutations: Save dirty state to Drive ──────────────────────────────────

    private debouncedSaveTimer: ReturnType<typeof setTimeout> | null = null;

    /**
     * Save current database to Drive (debounced, with lock + merge).
     * Called by AppComponent's auto-save effect after mutations.
     *
     * @param forceImmediate If true, bypasses the SYNC_DEBOUNCE_MS rate limit check.
     */
    async saveToDrive(forceImmediate = false): Promise<void> {
        const accessToken: string | null = this.authService.accessToken();
        const userId: string | null = this.authService.userId();
        if (!accessToken || !userId) return;

        if (this.syncInProgress) {
            this.pendingFollowUpSync = true;
            return;
        }

        const now: number = Date.now();
        if (!forceImmediate && now - this.lastSyncTime < SYNC_DEBOUNCE_MS) {
            if (this.debouncedSaveTimer === null) {
                const remaining = SYNC_DEBOUNCE_MS - (now - this.lastSyncTime);
                this.debouncedSaveTimer = setTimeout(() => {
                    this.debouncedSaveTimer = null;
                    void this.saveToDrive(true);
                }, remaining);
            }
            return;
        }

        this.syncInProgress = true;
        this.pendingFollowUpSync = false;
        this.isSyncing.set(true);
        this.ledgerStore.syncStatus.set('uploading');
        let syncSucceeded = false;

        try {
            const clientId: string = getClientId();

            const lockAcquired: boolean = await acquireLock(
                accessToken,
                clientId,
                navigator.userAgent
            );
            if (!lockAcquired) {
                console.warn('[Sync] Could not acquire lock — another device is syncing');
                this.ledgerStore.syncStatus.set('error');
                this.ledgerStore.syncError.set('Another device is currently syncing');
                return;
            }

            try {
                let hasUnresolvedConflicts = false;

                // Check for remote changes and merge before uploading
                const driveFile: IDriveFile | null = await findDatabaseFile(accessToken);
                if (driveFile) {
                    const remoteEncrypted = await downloadDatabase(accessToken, driveFile.id);
                    const remoteDecrypted = await decryptDatabase(
                        remoteEncrypted,
                        this.requirePassphrase()
                    );

                    const localDb = getDb();
                    if (localDb) {
                        const remoteDb = this.instantiateRemoteDb(localDb, remoteDecrypted);
                        try {
                            await runMaintenanceForDb(remoteDb);
                            const lastSyncTime = getLastDriveSyncTime(userId);
                            const mergeResult: IMergeResult =
                                await SQLiteMergeEngine.mergeRemoteIntoLocal(
                                    remoteDb,
                                    localDb,
                                    lastSyncTime
                                );
                            if (mergeResult.mergedCount > 0 || mergeResult.conflicts.length > 0) {
                                this.ledgerStore.syncStatus.set('merging');
                                await this.ledgerStore.loadFromEncryptedData(
                                    new Uint8Array(localDb.export())
                                );
                                this.ledgerStore.mergeCount.set(mergeResult.mergedCount);
                                if (mergeResult.conflicts.length > 0) {
                                    hasUnresolvedConflicts = true;
                                    this.ledgerStore.syncConflicts.set(mergeResult.conflicts);
                                }
                            }
                        } finally {
                            remoteDb.close();
                        }
                    }
                }

                // Do NOT overwrite remote Drive file when unresolved conflicts exist
                if (hasUnresolvedConflicts) {
                    return;
                }

                // Export, encrypt, upload
                await this.uploadToDrive(accessToken, userId, driveFile?.id ?? null);
                this.lastSyncTime = Date.now();
                syncSucceeded = true;
            } finally {
                await releaseLock(accessToken, clientId);
            }
        } catch (error: unknown) {
            if (error instanceof GDriveAuthError) {
                this.ledgerStore.authError.set(true);
                this.ledgerStore.syncStatus.set('pending-local');
            } else {
                console.error('[Sync] Failed to save to Drive:', error);
                this.ledgerStore.syncStatus.set('error');
                this.ledgerStore.syncError.set(
                    error instanceof Error ? error.message : 'Unknown error'
                );
                this.posthogService.posthog.capture('sync_failed', {
                    operation: 'save',
                    error_message: error instanceof Error ? error.message : 'Unknown error'
                });
            }
        } finally {
            const shouldFollowUp = this.pendingFollowUpSync && syncSucceeded;
            this.pendingFollowUpSync = false;
            this.syncInProgress = false;
            this.isSyncing.set(false);
            if (shouldFollowUp) {
                void this.saveToDrive(true);
            }
        }
    }

    // ── Utility methods ───────────────────────────────────────────────────────

    async refreshLockStatus(): Promise<void> {
        const accessToken = this.authService.accessToken();
        if (!accessToken) return;
        try {
            const status = await getLockStatus(accessToken);
            this.ledgerStore.lockStatus.set(status);
        } catch (error) {
            console.error('[Sync] Failed to refresh lock status:', error);
        }
    }

    async forceReleaseSyncLock(): Promise<void> {
        const accessToken = this.authService.accessToken();
        if (!accessToken) return;
        try {
            await forceReleaseLock(accessToken);
            this.ledgerStore.lockStatus.set(null);
            this.ledgerStore.syncError.set(null);
        } catch (error) {
            console.error('[Sync] Failed to force release lock:', error);
        }
    }

    async flushPendingUpload(): Promise<void> {
        if (this.debouncedSaveTimer !== null) {
            clearTimeout(this.debouncedSaveTimer);
            this.debouncedSaveTimer = null;
        }
        return this.saveToDrive(true);
    }

    getSyncStatus(): ISyncStatus {
        return { inProgress: this.syncInProgress, lastSyncTime: this.lastSyncTime };
    }

    // ── Private helpers ───────────────────────────────────────────────────────

    private async downloadAndMerge(
        accessToken: string,
        userId: string,
        driveFile: IDriveFile
    ): Promise<boolean> {
        const clientId = getClientId();
        const lockAcquired = await acquireLock(accessToken, clientId, navigator.userAgent);
        if (!lockAcquired) {
            console.warn(
                '[Sync] Could not acquire lock during downloadAndMerge — another device is syncing'
            );
            this.ledgerStore.syncStatus.set('error');
            this.ledgerStore.syncError.set('Another device is currently syncing');
            return false;
        }

        try {
            this.ledgerStore.syncStatus.set('downloading');

            const encryptedData = await downloadDatabase(accessToken, driveFile.id);
            const decryptedData = await decryptDatabase(encryptedData, this.requirePassphrase());

            if (!this.ledgerStore.isInitialized()) {
                // New device — load Drive data directly (no merge needed)
                await this.ledgerStore.loadFromEncryptedData(decryptedData);
                if (!this.ledgerStore.isInitialized()) {
                    throw new Error('Failed to initialize database from downloaded Drive snapshot');
                }
                const now = Date.now();
                await saveLocalSnapshot(encryptedData, now, userId);
                this.ledgerStore.hasLocalFallback.set(true);
                this.ledgerStore.syncStatus.set('synced');
                if (!this.pendingFollowUpSync) {
                    this.ledgerStore.isDirty.set(false);
                }
                saveLastDriveSyncTime(now, userId);
                this.posthogService.posthog.capture('data_loaded_from_drive', {
                    source: 'drive',
                    is_returning_user: true
                });
                return true;
            }

            // Existing device — merge Drive into local
            this.ledgerStore.syncStatus.set('merging');
            let hasUnresolvedConflicts = false;
            const localDb = getDb();
            if (localDb) {
                const remoteDb = this.instantiateRemoteDb(localDb, decryptedData);
                try {
                    await runMaintenanceForDb(remoteDb);
                    const lastSyncTime = getLastDriveSyncTime(userId);
                    const mergeResult: IMergeResult = await SQLiteMergeEngine.mergeRemoteIntoLocal(
                        remoteDb,
                        localDb,
                        lastSyncTime
                    );
                    if (mergeResult.mergedCount > 0 || mergeResult.conflicts.length > 0) {
                        await this.ledgerStore.loadFromEncryptedData(
                            new Uint8Array(localDb.export())
                        );
                        this.ledgerStore.mergeCount.set(mergeResult.mergedCount);
                        if (mergeResult.conflicts.length > 0) {
                            hasUnresolvedConflicts = true;
                            this.ledgerStore.syncConflicts.set(mergeResult.conflicts);
                        }
                        this.posthogService.posthog.capture('data_merged_from_drive', {
                            merge_count: mergeResult.mergedCount,
                            conflict_count: mergeResult.conflicts.length
                        });
                    }
                } finally {
                    remoteDb.close();
                }
            }

            // Do NOT upload back to Drive when unresolved conflicts exist
            if (hasUnresolvedConflicts) {
                return false;
            }

            // Upload merged result back to Drive
            await this.uploadToDrive(accessToken, userId, driveFile.id);
            return true;
        } finally {
            await releaseLock(accessToken, clientId);
        }
    }

    private async uploadToDrive(
        accessToken: string,
        userId: string,
        driveFileId: string | null
    ): Promise<void> {
        this.ledgerStore.syncStatus.set('uploading');
        const dbExport = this.ledgerStore.exportForSync();
        const encrypted = await encryptDatabase(dbExport, this.requirePassphrase());
        await uploadDatabase(accessToken, encrypted, driveFileId ?? undefined);
        const now = Date.now();
        await saveLocalSnapshot(encrypted, now, userId);
        saveLastDriveSyncTime(now, userId);
        this.ledgerStore.hasLocalFallback.set(true);
        this.ledgerStore.syncStatus.set('synced');
        // Preserve dirty flag if a local mutation requested another sync while upload was in flight
        if (!this.pendingFollowUpSync) {
            this.ledgerStore.isDirty.set(false);
        }
        this.ledgerStore.syncError.set(null);
    }

    private instantiateRemoteDb(localDb: Database, data: Uint8Array): Database {
        const DatabaseCtor = (
            localDb as unknown as { constructor: new (d: Uint8Array) => Database }
        ).constructor;
        return new DatabaseCtor(data);
    }

    private requirePassphrase(): string {
        const passphrase = this.ledgerStore.vaultPassphrase();
        if (!passphrase) {
            throw new VaultCryptoError(
                VaultCryptoErrorCode.MissingPassphrase,
                'Vault is locked. Enter your passphrase to decrypt or sync your ledger.'
            );
        }
        return passphrase;
    }
}
