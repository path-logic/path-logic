import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import * as fs from 'fs';
import * as path from 'path';
import type { SqlJsStatic } from 'sql.js';
import initSqlJs from 'sql.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AccountType, TransactionStatus, type Cents, type ISODateString } from '@core';
import { encryptDatabase } from '../../lib/crypto/encryption';
import { type ILockStatus } from '../../lib/storage/GoogleDriveAdapter';
import {
    getLastDriveSyncTime,
    saveLastDriveSyncTime,
    saveLocalSnapshot
} from '../../lib/storage/LocalPersistenceAdapter';
import {
    getClientId,
    initDatabase,
    insertAccount,
    insertPayee,
    insertTransaction,
    resetDatabase,
    runMaintenanceForDb,
    SQL_QUERIES
} from '../../lib/storage/SQLiteAdapter';
import { SQLiteMergeEngine, type ITransactionConflict } from '../../lib/sync/MergeEngine';
import { AuthService } from '../auth/auth.service';
import { LedgerStore, type SyncStatus } from '../ledger-store/ledger.store';
import { PostHogService } from '../posthog/posthog.service';
import { SyncService } from './sync.service';

const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const wasmBinary = fs.readFileSync(wasmPath);

let SQL: SqlJsStatic;

function createInMemoryIndexedDB(): IDBFactory {
    const stores = new Map<string, Map<string, unknown>>();
    return {
        open: (dbName: string): IDBOpenDBRequest => {
            let dbStore = stores.get(dbName);
            const needsUpgrade = !dbStore;
            if (!dbStore) {
                dbStore = new Map<string, unknown>();
                stores.set(dbName, dbStore);
            }
            const mockDb = {
                objectStoreNames: {
                    contains: (name: string): boolean => name === 'backups' && !needsUpgrade
                },
                createObjectStore: (): Record<string, never> => ({}),
                close: vi.fn(),
                transaction: (): IDBTransaction => {
                    const tx = {
                        oncomplete: null as (() => void) | null,
                        onerror: null as (() => void) | null,
                        onabort: null as (() => void) | null,
                        error: null as DOMException | null,
                        objectStore: () => ({
                            put: (value: unknown, key: string): IDBRequest => {
                                dbStore!.set(key, value);
                                const req = {
                                    result: key,
                                    error: null,
                                    onsuccess: null as ((e: Event) => void) | null,
                                    onerror: null
                                };
                                queueMicrotask(() => {
                                    req.onsuccess?.(new Event('success'));
                                    tx.oncomplete?.();
                                });
                                return req as unknown as IDBRequest;
                            },
                            get: (key: string): IDBRequest => {
                                const req = {
                                    result: dbStore!.get(key),
                                    error: null,
                                    onsuccess: null as ((e: Event) => void) | null,
                                    onerror: null
                                };
                                queueMicrotask(() => {
                                    req.onsuccess?.(new Event('success'));
                                    tx.oncomplete?.();
                                });
                                return req as unknown as IDBRequest;
                            },
                            delete: (key: string): IDBRequest => {
                                dbStore!.delete(key);
                                const req = {
                                    result: undefined,
                                    error: null,
                                    onsuccess: null as ((e: Event) => void) | null,
                                    onerror: null
                                };
                                queueMicrotask(() => {
                                    req.onsuccess?.(new Event('success'));
                                    tx.oncomplete?.();
                                });
                                return req as unknown as IDBRequest;
                            },
                            clear: (): IDBRequest => {
                                dbStore!.clear();
                                const req = {
                                    result: undefined,
                                    error: null,
                                    onsuccess: null as ((e: Event) => void) | null,
                                    onerror: null
                                };
                                queueMicrotask(() => {
                                    req.onsuccess?.(new Event('success'));
                                    tx.oncomplete?.();
                                });
                                return req as unknown as IDBRequest;
                            }
                        })
                    };
                    return tx as unknown as IDBTransaction;
                }
            } as unknown as IDBDatabase;

            const openReq = {
                result: mockDb,
                error: null,
                onsuccess: null as ((e: Event) => void) | null,
                onerror: null,
                onupgradeneeded: null as ((e: IDBVersionChangeEvent) => void) | null
            };
            queueMicrotask(() => {
                if (needsUpgrade && openReq.onupgradeneeded) {
                    openReq.onupgradeneeded({
                        target: openReq
                    } as unknown as IDBVersionChangeEvent);
                }
                openReq.onsuccess?.(new Event('success'));
            });
            return openReq as unknown as IDBOpenDBRequest;
        }
    } as unknown as IDBFactory;
}

interface IMockDriveState {
    dbBlob: Uint8Array | null;
    dbModifiedTime: string;
    locks: Map<string, ILockStatus>;
    lockCreatedCount: number;
    lockDeletedCount: number;
    dbUploadCount: number;
    onDbUpload?: () => Promise<void>;
}

function readBlobAsText(blob: Blob): Promise<string> {
    if (typeof blob.text === 'function') {
        return blob.text();
    }
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (): void => resolve(String(reader.result ?? ''));
        reader.onerror = (): void => reject(reader.error ?? new Error('FileReader error'));
        reader.readAsText(blob);
    });
}

function readBlobAsBytes(blob: Blob): Promise<Uint8Array> {
    if (typeof blob.arrayBuffer === 'function') {
        return blob.arrayBuffer().then(buf => new Uint8Array(buf));
    }
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (): void => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = (): void => reject(reader.error ?? new Error('FileReader error'));
        reader.readAsArrayBuffer(blob);
    });
}

function createMockDriveFetch(state: IMockDriveState): typeof fetch {
    let lockSeq = 0;

    return (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        // Upload endpoints (multipart POST/PATCH)
        if (url.includes('/upload/drive/v3/files')) {
            const form = init?.body as FormData;
            const metaBlob = form.get('metadata') as Blob;
            const fileBlob = form.get('file') as Blob;
            const meta = JSON.parse(await readBlobAsText(metaBlob)) as { name: string };

            if (meta.name.includes('sync-lock')) {
                const lockObj = JSON.parse(await readBlobAsText(fileBlob)) as ILockStatus;
                const lockId = `lock-${++lockSeq}`;
                state.locks.set(lockId, lockObj);
                state.lockCreatedCount++;
                return new Response(JSON.stringify({ id: lockId }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                });
            }

            // DB upload
            state.dbUploadCount++;
            if (state.onDbUpload) {
                await state.onDbUpload();
            }
            state.dbBlob = await readBlobAsBytes(fileBlob);
            state.dbModifiedTime = new Date().toISOString();
            return new Response(JSON.stringify({ id: 'drive-db-1' }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        // Delete lock / file
        if (method === 'DELETE' && url.includes('/drive/v3/files/')) {
            const fileId = url.split('/drive/v3/files/')[1]?.split('?')[0] ?? '';
            if (state.locks.has(fileId)) {
                state.locks.delete(fileId);
                state.lockDeletedCount++;
            }
            return new Response(null, { status: 204 });
        }

        // Download file media
        if (url.includes('alt=media')) {
            const fileId = url.split('/drive/v3/files/')[1]?.split('?')[0] ?? '';
            if (state.locks.has(fileId)) {
                return new Response(JSON.stringify(state.locks.get(fileId)), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                });
            }
            if (fileId === 'drive-db-1' && state.dbBlob) {
                return new Response(state.dbBlob as BodyInit, { status: 200 });
            }
            return new Response('Not found', { status: 404 });
        }

        // List queries
        if (url.includes('/drive/v3/files?')) {
            if (url.includes('sync-lock')) {
                const files = Array.from(state.locks.keys()).map(id => ({
                    id,
                    name: 'sync-lock.json',
                    modifiedTime: new Date().toISOString()
                }));
                return new Response(JSON.stringify({ files }), {
                    status: 200,
                    headers: { 'Content-Type': 'application/json' }
                });
            }
            // DB file search
            const files = state.dbBlob
                ? [
                      {
                          id: 'drive-db-1',
                          name: 'path-logic-ledger-development.db.enc',
                          modifiedTime: state.dbModifiedTime
                      }
                  ]
                : [];
            return new Response(JSON.stringify({ files }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        return new Response('Not found', { status: 404 });
    }) as typeof fetch;
}

describe('SyncService', () => {
    const PASSPHRASE = 'test-vault-passphrase';
    const USER_ID = 'user-sync-1';

    let service: SyncService;
    let driveState: IMockDriveState;
    let mockLedgerStore: {
        userId: string | null;
        vaultPassphrase: ReturnType<typeof signal<string | null>>;
        isLoading: ReturnType<typeof signal<boolean>>;
        isInitialized: ReturnType<typeof signal<boolean>>;
        hasLocalFallback: ReturnType<typeof signal<boolean>>;
        authError: ReturnType<typeof signal<boolean>>;
        isDirty: ReturnType<typeof signal<boolean>>;
        syncStatus: ReturnType<typeof signal<SyncStatus>>;
        syncError: ReturnType<typeof signal<string | null>>;
        lockStatus: ReturnType<typeof signal<ILockStatus | null>>;
        mergeCount: ReturnType<typeof signal<number>>;
        syncConflicts: ReturnType<typeof signal<Array<ITransactionConflict>>>;
        initialize: ReturnType<typeof vi.fn>;
        loadFromEncryptedData: ReturnType<typeof vi.fn>;
        exportForSync: ReturnType<typeof vi.fn>;
    };

    beforeAll(async () => {
        SQL = await initSqlJs({
            wasmBinary: wasmBinary.buffer.slice(
                wasmBinary.byteOffset,
                wasmBinary.byteOffset + wasmBinary.byteLength
            ) as ArrayBuffer
        });
    });

    beforeEach(async () => {
        localStorage.clear();
        localStorage.setItem('path_logic_client_id', 'unified-client-123');
        vi.stubGlobal('indexedDB', createInMemoryIndexedDB());

        if (typeof window !== 'undefined') {
            (window as unknown as Record<string, unknown>)['initSqlJs'] = () =>
                Promise.resolve(SQL);
        }
        resetDatabase();
        const db = await initDatabase();

        driveState = {
            dbBlob: null,
            dbModifiedTime: new Date(Date.now() + 60_000).toISOString(),
            locks: new Map<string, ILockStatus>(),
            lockCreatedCount: 0,
            lockDeletedCount: 0,
            dbUploadCount: 0
        };
        vi.stubGlobal('fetch', createMockDriveFetch(driveState));

        mockLedgerStore = {
            userId: USER_ID,
            vaultPassphrase: signal<string | null>(PASSPHRASE),
            isLoading: signal<boolean>(false),
            isInitialized: signal<boolean>(true),
            hasLocalFallback: signal<boolean>(false),
            authError: signal<boolean>(false),
            isDirty: signal<boolean>(true),
            syncStatus: signal<SyncStatus>('synced'),
            syncError: signal<string | null>(null),
            lockStatus: signal<ILockStatus | null>(null),
            mergeCount: signal<number>(0),
            syncConflicts: signal<Array<ITransactionConflict>>([]),
            initialize: vi.fn(async () => {
                mockLedgerStore.isInitialized.set(true);
            }),
            loadFromEncryptedData: vi.fn(async () => {
                mockLedgerStore.isInitialized.set(true);
            }),
            exportForSync: vi.fn(() => new Uint8Array(db.export()))
        };

        TestBed.configureTestingModule({
            providers: [
                SyncService,
                { provide: LedgerStore, useValue: mockLedgerStore },
                {
                    provide: AuthService,
                    useValue: {
                        accessToken: signal<string | null>('access-tok'),
                        userId: signal<string | null>(USER_ID)
                    }
                },
                {
                    provide: PostHogService,
                    useValue: { posthog: { capture: vi.fn() } }
                }
            ]
        });

        service = TestBed.inject(SyncService);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        resetDatabase();
        localStorage.clear();
    });

    describe('initFromLocal', () => {
        it('returns false if loadFromEncryptedData fails to set ledgerStore.isInitialized()', async () => {
            const encrypted = await encryptDatabase(new Uint8Array([1, 2, 3]), PASSPHRASE);
            await saveLocalSnapshot(encrypted, 1000, USER_ID);

            mockLedgerStore.isInitialized.set(false);
            mockLedgerStore.loadFromEncryptedData.mockImplementationOnce(async () => {
                // Simulates loadFromEncryptedData catching a SQLite error without initializing
            });

            const result = await service.initFromLocal(USER_ID);
            expect(result).toBe(false);
            expect(mockLedgerStore.hasLocalFallback()).toBe(false);
        });

        it('returns true when local snapshot decrypts and initializes LedgerStore', async () => {
            const encrypted = await encryptDatabase(new Uint8Array([1, 2, 3]), PASSPHRASE);
            await saveLocalSnapshot(encrypted, 1000, USER_ID);

            mockLedgerStore.isInitialized.set(false);

            const result = await service.initFromLocal(USER_ID);
            expect(result).toBe(true);
            expect(mockLedgerStore.hasLocalFallback()).toBe(true);
        });
    });

    describe('downloadAndMerge locking, remote DB migration, and conflict protection', () => {
        it('acquires Drive lock, migrates a legacy remote DB via runMaintenanceForDb, merges, uploads, and releases lock with unified clientId', async () => {
            // Create a legacy remote DB missing newer columns (e.g. linkedTransferId) so runMaintenanceForDb MUST run before merge!
            const legacyRemote = new SQL.Database();
            legacyRemote.run(`
                CREATE TABLE accounts (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
                    institutionName TEXT NOT NULL, isActive INTEGER NOT NULL DEFAULT 1,
                    createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
                );
                INSERT INTO accounts (id, name, type, institutionName, isActive, createdAt, updatedAt)
                VALUES ('acc-legacy', 'Legacy Savings', 'savings', 'OldBank', 1, '2026-08-10T10:00:00Z', '2026-08-10T10:00:00Z');
            `);
            const legacyBytes = new Uint8Array(legacyRemote.export());
            legacyRemote.close();

            driveState.dbBlob = await encryptDatabase(legacyBytes, PASSPHRASE);
            driveState.dbModifiedTime = new Date(Date.now() + 10_000).toISOString();
            saveLastDriveSyncTime(1000, USER_ID);

            await service.syncFromDrive();

            expect(driveState.lockCreatedCount).toBe(1);
            expect(driveState.lockDeletedCount).toBe(1);
            expect(driveState.locks.size).toBe(0);
            expect(driveState.dbUploadCount).toBe(1);
            expect(getClientId()).toBe('unified-client-123');
            expect(getLastDriveSyncTime(USER_ID)).toBeGreaterThan(1000);
        });

        it('does NOT call uploadToDrive when downloadAndMerge detects unresolved conflicts', async () => {
            const lastSync = new Date('2026-08-10T08:00:00.000Z').getTime();
            saveLastDriveSyncTime(lastSync, USER_ID);

            // Seed local transaction modified after lastSync
            insertAccount({
                id: 'acc-1',
                name: 'Checking',
                type: AccountType.Checking,
                institutionName: 'Bank',
                clearedBalance: 0 as Cents,
                pendingBalance: 0 as Cents,
                isActive: true,
                deletedAt: null,
                createdAt: '2026-08-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-08-01T00:00:00Z' as ISODateString
            });
            insertPayee({
                id: 'p-1',
                name: 'Coffee',
                address: null,
                city: null,
                state: null,
                zipCode: null,
                latitude: null,
                longitude: null,
                website: null,
                phone: null,
                notes: null,
                defaultCategoryId: null,
                createdAt: '2026-08-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-08-01T00:00:00Z' as ISODateString
            });
            insertTransaction({
                id: 'tx-conflict',
                accountId: 'acc-1',
                payeeId: 'p-1',
                date: '2026-08-10' as ISODateString,
                payee: 'Coffee',
                memo: 'Local edit',
                totalAmount: -500 as Cents,
                status: TransactionStatus.Cleared,
                splits: [{ id: 'sp-l', categoryId: null, memo: '', amount: -500 as Cents }],
                checkNumber: null,
                importHash: 'h1',
                createdAt: '2026-08-10T07:00:00Z' as ISODateString,
                updatedAt: '2026-08-10T09:00:00Z' as ISODateString
            });

            // Build remote DB with conflicting edit on same transaction after lastSync
            const remoteDb = new SQL.Database();
            await runMaintenanceForDb(remoteDb);
            remoteDb.run(SQL_QUERIES.INSERT_TRANSACTION, [
                'tx-conflict',
                'acc-1',
                'p-1',
                '2026-08-10',
                'Coffee',
                'Remote edit',
                -750,
                'cleared',
                null,
                'h1',
                null,
                0,
                'other-client',
                '2026-08-10T07:00:00Z',
                '2026-08-10T09:15:00Z'
            ]);
            driveState.dbBlob = await encryptDatabase(
                new Uint8Array(remoteDb.export()),
                PASSPHRASE
            );
            driveState.dbModifiedTime = new Date('2026-08-10T09:15:00Z').toISOString();
            remoteDb.close();

            await service.syncFromDrive();

            expect(mockLedgerStore.syncConflicts()).toHaveLength(1);
            expect(driveState.dbUploadCount).toBe(0);
            expect(driveState.locks.size).toBe(0);
        });
    });

    describe('saveToDrive conflict protection and in-flight dirty-flag race', () => {
        it('does NOT upload when saveToDrive merge finds unresolved conflicts', async () => {
            const remoteDb = new SQL.Database();
            await runMaintenanceForDb(remoteDb);
            driveState.dbBlob = await encryptDatabase(
                new Uint8Array(remoteDb.export()),
                PASSPHRASE
            );
            remoteDb.close();

            const conflict: ITransactionConflict = {
                id: 'tx-c',
                mine: {
                    date: '2026-08-10',
                    payee: 'A',
                    totalAmount: -100,
                    memo: '',
                    status: 'cleared',
                    checkNumber: null,
                    accountId: 'acc-1',
                    payeeId: 'p-1',
                    importHash: 'h',
                    updatedAt: '2026-08-10T10:00:00Z'
                },
                theirs: {
                    date: '2026-08-10',
                    payee: 'A',
                    totalAmount: -200,
                    memo: '',
                    status: 'cleared',
                    checkNumber: null,
                    accountId: 'acc-1',
                    payeeId: 'p-1',
                    importHash: 'h',
                    updatedAt: '2026-08-10T10:05:00Z'
                }
            };
            vi.spyOn(SQLiteMergeEngine, 'mergeRemoteIntoLocal').mockResolvedValueOnce({
                mergedCount: 0,
                conflicts: [conflict]
            });

            await service.saveToDrive(true);

            expect(mockLedgerStore.syncConflicts()).toEqual([conflict]);
            expect(driveState.dbUploadCount).toBe(0);
            expect(driveState.locks.size).toBe(0);
        });

        it('preserves dirty state and runs a follow-up sync when a mutation requests saveToDrive while an upload is in flight', async () => {
            let releaseFirstUpload!: () => void;
            const firstUploadGate = new Promise<void>(resolve => {
                releaseFirstUpload = resolve;
            });

            let firstUploadStarted = false;
            driveState.onDbUpload = async (): Promise<void> => {
                if (!firstUploadStarted) {
                    firstUploadStarted = true;
                    await firstUploadGate;
                }
            };

            const firstSync = service.saveToDrive(true);
            await vi.waitFor(() => expect(firstUploadStarted).toBe(true), { timeout: 3000 });

            // Local mutation arrives while first upload is in flight
            mockLedgerStore.isDirty.set(true);
            await service.saveToDrive(true);

            releaseFirstUpload();
            await firstSync;

            // Follow-up sync should execute a second upload automatically
            await vi.waitFor(() => expect(driveState.dbUploadCount).toBe(2), { timeout: 4000 });
            await vi.waitFor(() => expect(service.isSyncing()).toBe(false), { timeout: 4000 });

            expect(mockLedgerStore.isDirty()).toBe(false);
            expect(driveState.locks.size).toBe(0);
        });
    });
});
