import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    clearLastDriveSyncTime,
    clearLocalSnapshot,
    getLastDriveSyncTime,
    getLocalVersion,
    loadLocalSnapshot,
    saveLastDriveSyncTime,
    saveLocalSnapshot
} from './LocalPersistenceAdapter';

interface IMockIDBRequest<T = unknown> {
    result: T;
    error: DOMException | null;
    onsuccess: ((event: Event) => void) | null;
    onerror: ((event: Event) => void) | null;
    onupgradeneeded?: ((event: IDBVersionChangeEvent) => void) | null;
}

function createInMemoryIndexedDB(): {
    idb: IDBFactory;
    closeSpy: ReturnType<typeof vi.fn>;
    stores: Map<string, Map<string, unknown>>;
} {
    const stores = new Map<string, Map<string, unknown>>();
    const closeSpy = vi.fn();

    const idb = {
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
                close: closeSpy,
                transaction: (_storeName: string, _mode: IDBTransactionMode): IDBTransaction => {
                    const tx = {
                        oncomplete: null as (() => void) | null,
                        onerror: null as (() => void) | null,
                        onabort: null as (() => void) | null,
                        error: null as DOMException | null,
                        objectStore: () => ({
                            put: (value: unknown, key: string): IDBRequest => {
                                dbStore!.set(key, value);
                                const req: IMockIDBRequest = {
                                    result: key,
                                    error: null,
                                    onsuccess: null,
                                    onerror: null
                                };
                                queueMicrotask(() => {
                                    req.onsuccess?.(new Event('success'));
                                    tx.oncomplete?.();
                                });
                                return req as unknown as IDBRequest;
                            },
                            get: (key: string): IDBRequest => {
                                const req: IMockIDBRequest = {
                                    result: dbStore!.get(key),
                                    error: null,
                                    onsuccess: null,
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
                                const req: IMockIDBRequest = {
                                    result: undefined,
                                    error: null,
                                    onsuccess: null,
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
                                const req: IMockIDBRequest = {
                                    result: undefined,
                                    error: null,
                                    onsuccess: null,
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

            const openReq: IMockIDBRequest<IDBDatabase> = {
                result: mockDb,
                error: null,
                onsuccess: null,
                onerror: null,
                onupgradeneeded: null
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

    return { idb, closeSpy, stores };
}

describe('LocalPersistenceAdapter', () => {
    let closeSpy: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        localStorage.clear();
        const mock = createInMemoryIndexedDB();
        closeSpy = mock.closeSpy;
        vi.stubGlobal('indexedDB', mock.idb);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        localStorage.clear();
    });

    it('isolates snapshots by userId and closes IDB connections on save, load, and clear', async () => {
        const aliceData = new Uint8Array([1, 2, 3, 4]);
        const bobData = new Uint8Array([9, 8, 7, 6]);

        await saveLocalSnapshot(aliceData, 1000, 'user-alice');
        await saveLocalSnapshot(bobData, 2000, 'user-bob');

        const aliceSnap = await loadLocalSnapshot('user-alice');
        const bobSnap = await loadLocalSnapshot('user-bob');

        expect(aliceSnap?.encryptedData).toEqual(aliceData);
        expect(aliceSnap?.version).toBe(1000);
        expect(bobSnap?.encryptedData).toEqual(bobData);
        expect(bobSnap?.version).toBe(2000);

        expect(await getLocalVersion('user-alice')).toBe(1000);
        expect(await getLocalVersion('user-missing')).toBe(0);

        await clearLocalSnapshot('user-alice');
        expect(await loadLocalSnapshot('user-alice')).toBeNull();
        expect(await loadLocalSnapshot('user-bob')).not.toBeNull();

        // Every IndexedDB operation must close its handle
        expect(closeSpy.mock.calls.length).toBeGreaterThanOrEqual(8);
    });

    it('stores deviceId under the unified path_logic_client_id key', async () => {
        localStorage.setItem('path_logic_client_id', 'unified-client-xyz');
        await saveLocalSnapshot(new Uint8Array([42]), 5000, 'user-1');

        const snap = await loadLocalSnapshot('user-1');
        expect(snap?.deviceId).toBe('unified-client-xyz');
    });

    it('scopes lastDriveSyncTime by userId and clears cleanly', () => {
        saveLastDriveSyncTime(1700000001000, 'user-a');
        saveLastDriveSyncTime(1700000002000, 'user-b');

        expect(getLastDriveSyncTime('user-a')).toBe(1700000001000);
        expect(getLastDriveSyncTime('user-b')).toBe(1700000002000);
        expect(getLastDriveSyncTime('user-c')).toBe(0);

        clearLastDriveSyncTime('user-a');
        expect(getLastDriveSyncTime('user-a')).toBe(0);
        expect(getLastDriveSyncTime('user-b')).toBe(1700000002000);
    });
});
