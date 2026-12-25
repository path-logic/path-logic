import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GDriveAuthError } from './errors';
import {
    acquireLock,
    findDatabaseFile,
    listExportPackageFolders,
    listFilesInPackageFolder,
    releaseLock,
    type ILockStatus
} from './GoogleDriveAdapter';

function jsonResponse(body: unknown, status: number = 200, statusText: string = 'OK'): Response {
    return new Response(JSON.stringify(body), {
        status,
        statusText,
        headers: { 'Content-Type': 'application/json' }
    });
}

describe('GoogleDriveAdapter', () => {
    const fetchMock = vi.fn<typeof fetch>();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal('fetch', fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    describe('findDatabaseFile', () => {
        it('requests fields=files(id,name,modifiedTime) and returns modifiedTime', async () => {
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [
                        {
                            id: 'db-file-1',
                            name: 'path-logic-ledger-development.db.enc',
                            modifiedTime: '2026-08-10T12:34:56.000Z'
                        }
                    ]
                })
            );

            const file = await findDatabaseFile('tok-123');

            expect(file).toEqual({
                id: 'db-file-1',
                name: 'path-logic-ledger-development.db.enc',
                modifiedTime: '2026-08-10T12:34:56.000Z'
            });
            const calledUrl = String(fetchMock.mock.calls[0]?.[0] ?? '');
            expect(calledUrl).toContain('fields=files(id,name,modifiedTime)');
        });

        it('throws GDriveAuthError on 401 response', async () => {
            fetchMock.mockResolvedValueOnce(
                jsonResponse({ error: { message: 'Invalid credentials' } }, 401, 'Unauthorized')
            );

            await expect(findDatabaseFile('expired-tok')).rejects.toBeInstanceOf(GDriveAuthError);
        });
    });

    describe('pagination with nextPageToken', () => {
        it('listExportPackageFolders iterates across all nextPageToken pages', async () => {
            // 1. ensureExportsParentFolder -> finds root folder
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'root-exports-id', name: 'Path Logic Exports', modifiedTime: '' }]
                })
            );
            // 2. Page 1 of subfolders
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [
                        { id: 'f1', name: '20260801', modifiedTime: '2026-08-01T00:00:00Z' },
                        { id: 'f2', name: '20260802', modifiedTime: '2026-08-02T00:00:00Z' }
                    ],
                    nextPageToken: 'page-2-token'
                })
            );
            // 3. Page 2 of subfolders
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'f3', name: '20260803', modifiedTime: '2026-08-03T00:00:00Z' }]
                })
            );

            const folders = await listExportPackageFolders('tok-123');

            expect(folders.map(f => f.id)).toEqual(['f1', 'f2', 'f3']);
            const page2Url = String(fetchMock.mock.calls[2]?.[0] ?? '');
            expect(page2Url).toContain('pageToken=page-2-token');
        });

        it('listFilesInPackageFolder iterates across all nextPageToken pages', async () => {
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'file-1', name: 'checking_1.qif.enc', modifiedTime: '' }],
                    nextPageToken: 'tok-p2'
                })
            );
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'file-2', name: 'export_metadata.json', modifiedTime: '' }]
                })
            );

            const files = await listFilesInPackageFolder('tok-123', 'folder-99');

            expect(files.map(f => f.id)).toEqual(['file-1', 'file-2']);
            expect(String(fetchMock.mock.calls[1]?.[0] ?? '')).toContain('pageToken=tok-p2');
        });
    });

    describe('acquireLock and releaseLock', () => {
        const futureIso = (): string => new Date(Date.now() + 300_000).toISOString();
        const pastIso = (): string => new Date(Date.now() - 300_000).toISOString();

        it('checks ALL lock files (not just files[0]) and refuses acquisition if any other client holds an active lock', async () => {
            const expiredLock: ILockStatus = {
                clientId: 'old-client',
                deviceName: 'OldDevice',
                issuedAt: pastIso(),
                expiresAt: pastIso(),
                status: 'merging'
            };
            const activeOtherLock: ILockStatus = {
                clientId: 'other-client',
                deviceName: 'OtherDevice',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };

            // List returns TWO lock files: index 0 is expired, index 1 is active by another client
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [
                        { id: 'lock-expired', name: 'sync-lock.json', modifiedTime: '' },
                        { id: 'lock-active', name: 'sync-lock.json', modifiedTime: '' }
                    ]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(expiredLock));
            fetchMock.mockResolvedValueOnce(jsonResponse(activeOtherLock));

            const acquired = await acquireLock('tok-123', 'my-client', 'MyBrowser', 0);

            expect(acquired).toBe(false);
            // Must NOT have deleted or posted any lock
            expect(fetchMock).toHaveBeenCalledTimes(3);
        });

        it('inspects HTTP status on stale lock DELETE and throws on server error', async () => {
            const expiredLock: ILockStatus = {
                clientId: 'old-client',
                deviceName: 'OldDevice',
                issuedAt: pastIso(),
                expiresAt: pastIso(),
                status: 'merging'
            };

            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'lock-expired', name: 'sync-lock.json', modifiedTime: '' }]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(expiredLock));
            // DELETE fails with 500
            fetchMock.mockResolvedValueOnce(
                jsonResponse({ error: 'internal' }, 500, 'Internal Server Error')
            );

            await expect(acquireLock('tok-123', 'my-client', 'MyBrowser', 0)).rejects.toThrow(
                /Failed to delete stale lock/
            );
        });

        it('acquires lock cleanly when no competing active locks exist', async () => {
            const myLock: ILockStatus = {
                clientId: 'my-client',
                deviceName: 'MyBrowser',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };

            // 1. Initial list: no locks
            fetchMock.mockResolvedValueOnce(jsonResponse({ files: [] }));
            // 2. POST new lock
            fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'lock-mine' }));
            // 3. Verification list: only our lock
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'lock-mine', name: 'sync-lock.json', modifiedTime: '' }]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(myLock));

            const acquired = await acquireLock('tok-123', 'my-client', 'MyBrowser', 0);
            expect(acquired).toBe(true);
        });

        it('backs off and cleans up own lock if a competing lock appears during concurrency verification', async () => {
            const myLock: ILockStatus = {
                clientId: 'my-client',
                deviceName: 'MyBrowser',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };
            const competitorLock: ILockStatus = {
                clientId: 'other-client',
                deviceName: 'OtherBrowser',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };

            // 1. Initial list: empty
            fetchMock.mockResolvedValueOnce(jsonResponse({ files: [] }));
            // 2. POST new lock
            fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'lock-mine' }));
            // 3. Verification list: BOTH our lock and competitor's lock exist
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [
                        { id: 'lock-mine', name: 'sync-lock.json', modifiedTime: '' },
                        { id: 'lock-other', name: 'sync-lock.json', modifiedTime: '' }
                    ]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(myLock));
            fetchMock.mockResolvedValueOnce(jsonResponse(competitorLock));
            // 4. releaseLock('tok-123', 'my-client') re-lists and deletes ONLY 'lock-mine'
            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [
                        { id: 'lock-mine', name: 'sync-lock.json', modifiedTime: '' },
                        { id: 'lock-other', name: 'sync-lock.json', modifiedTime: '' }
                    ]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(myLock));
            fetchMock.mockResolvedValueOnce(jsonResponse(competitorLock));
            fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

            const acquired = await acquireLock('tok-123', 'my-client', 'MyBrowser', 0);

            expect(acquired).toBe(false);
            const deleteCalls = fetchMock.mock.calls.filter(c => c[1]?.method === 'DELETE');
            expect(deleteCalls).toHaveLength(1);
            expect(String(deleteCalls[0]?.[0] ?? '')).toContain('/files/lock-mine');
        });

        it('releaseLock verifies clientId ownership and only deletes locks owned by caller', async () => {
            const myLock: ILockStatus = {
                clientId: 'my-client',
                deviceName: 'MyBrowser',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };
            const otherLock: ILockStatus = {
                clientId: 'other-client',
                deviceName: 'OtherBrowser',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };

            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [
                        { id: 'lock-other', name: 'sync-lock.json', modifiedTime: '' },
                        { id: 'lock-mine', name: 'sync-lock.json', modifiedTime: '' }
                    ]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(otherLock));
            fetchMock.mockResolvedValueOnce(jsonResponse(myLock));
            fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));

            await releaseLock('tok-123', 'my-client');

            const deleteCalls = fetchMock.mock.calls.filter(c => c[1]?.method === 'DELETE');
            expect(deleteCalls).toHaveLength(1);
            expect(String(deleteCalls[0]?.[0] ?? '')).toContain('/files/lock-mine');
        });

        it('releaseLock throws if DELETE returns non-404 error status', async () => {
            const myLock: ILockStatus = {
                clientId: 'my-client',
                deviceName: 'MyBrowser',
                issuedAt: new Date().toISOString(),
                expiresAt: futureIso(),
                status: 'merging'
            };

            fetchMock.mockResolvedValueOnce(
                jsonResponse({
                    files: [{ id: 'lock-mine', name: 'sync-lock.json', modifiedTime: '' }]
                })
            );
            fetchMock.mockResolvedValueOnce(jsonResponse(myLock));
            fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'forbidden' }, 403, 'Forbidden'));

            await expect(releaseLock('tok-123', 'my-client')).rejects.toBeInstanceOf(
                GDriveAuthError
            );
        });
    });
});
