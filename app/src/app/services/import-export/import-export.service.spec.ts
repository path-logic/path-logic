import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    AccountType,
    Frequency,
    PaymentMethod,
    ScheduleType,
    type Cents,
    type IAccount,
    type ICategory,
    type IPayee,
    type IRecurringSchedule,
    type ISODateString,
    type ITransaction
} from '../../core/domain/types';
import { createExportPackage, type IImportOptions } from '../../core/export-import';
import { AuthService } from '../auth/auth.service';
import { FeatureFlagService } from '../feature-flag/feature-flag.service';
import { LedgerStore } from '../ledger-store/ledger.store';
import { SyncService } from '../sync/sync.service';
import { UserSettingsStore } from '../user-settings-store/user-settings.store';
import { ImportExportService } from './import-export.service';

interface IMockDriveFileEntry {
    id: string;
    name: string;
    mimeType: string;
    parentId: string;
    content: string;
    modifiedTime: string;
}

function createInMemoryExportDriveFetch(): {
    fetchImpl: typeof fetch;
    files: Map<string, IMockDriveFileEntry>;
} {
    const files = new Map<string, IMockDriveFileEntry>();
    let seq = 0;

    const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();

        // Multipart export file upload
        if (url.includes('/upload/drive/v3/files') && method === 'POST') {
            const rawBody = String(init?.body ?? '');
            const parts = rawBody.split('\r\n---------314159265358979323846');
            const metaPart = parts[1] ?? '';
            const contentPart = parts[2] ?? '';
            const metaJson = metaPart.split('\r\n\r\n').slice(1).join('\r\n\r\n').trim();
            const content = contentPart.split('\r\n\r\n').slice(1).join('\r\n\r\n');
            const meta = JSON.parse(metaJson) as {
                name: string;
                mimeType: string;
                parents: Array<string>;
            };
            const id = `file-${++seq}`;
            const entry: IMockDriveFileEntry = {
                id,
                name: meta.name,
                mimeType: meta.mimeType,
                parentId: meta.parents[0] ?? 'appDataFolder',
                content,
                modifiedTime: new Date().toISOString()
            };
            files.set(id, entry);
            return new Response(
                JSON.stringify({
                    id: entry.id,
                    name: entry.name,
                    modifiedTime: entry.modifiedTime
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
        }

        // Folder creation
        if (url.endsWith('/drive/v3/files') && method === 'POST') {
            const meta = JSON.parse(String(init?.body ?? '{}')) as {
                name: string;
                mimeType: string;
                parents: Array<string>;
            };
            const id = `folder-${++seq}`;
            const entry: IMockDriveFileEntry = {
                id,
                name: meta.name,
                mimeType: meta.mimeType,
                parentId: meta.parents[0] ?? 'appDataFolder',
                content: '',
                modifiedTime: new Date().toISOString()
            };
            files.set(id, entry);
            return new Response(JSON.stringify({ id }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        // Download file content
        if (url.includes('alt=media')) {
            const fileId = url.split('/drive/v3/files/')[1]?.split('?')[0] ?? '';
            const entry = files.get(fileId);
            if (!entry) return new Response('Not found', { status: 404 });
            return new Response(entry.content, { status: 200 });
        }

        // List files / folders
        if (url.includes('/drive/v3/files?')) {
            const parsedUrl = new URL(url);
            const q = parsedUrl.searchParams.get('q') ?? '';
            const parentMatch = q.match(/'([^']+)' in parents/);
            const parentId = parentMatch?.[1];
            const nameMatch = q.match(/name='([^']+)'/);
            const nameFilter = nameMatch?.[1];
            const foldersOnly = q.includes("mimeType='application/vnd.google-apps.folder'");

            const matched = Array.from(files.values())
                .filter(f => !parentId || f.parentId === parentId)
                .filter(f => !nameFilter || f.name === nameFilter)
                .filter(f => !foldersOnly || f.mimeType === 'application/vnd.google-apps.folder')
                .map(f => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime }));

            return new Response(JSON.stringify({ files: matched }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    return { fetchImpl, files };
}

describe('ImportExportService', () => {
    let service: ImportExportService;
    let driveFiles: Map<string, IMockDriveFileEntry>;

    let addedAccounts: Array<IAccount>;
    let addedTransactions: Array<ITransaction>;
    let addedSchedules: Array<IRecurringSchedule>;
    let createdCategories: Array<{ name: string; parentId: string | null }>;
    let updatedPayees: Array<IPayee>;
    let toggledFlags: Array<[string, boolean]>;
    let updatedSettings: Array<[string, string]>;

    const baseImportOptions: IImportOptions = {
        settings: {
            mode: 'merge',
            categories: true,
            payees: true,
            recurringSchedules: true,
            featureFlags: true,
            userSettings: true
        },
        accountImportMode: 'merge',
        selectedAccountIdsToImport: ['acc-1'],
        existingAccountIdsToDelete: []
    };

    beforeEach(() => {
        vi.clearAllMocks();
        addedAccounts = [];
        addedTransactions = [];
        addedSchedules = [];
        createdCategories = [];
        updatedPayees = [];
        toggledFlags = [];
        updatedSettings = [];

        const mockDrive = createInMemoryExportDriveFetch();
        driveFiles = mockDrive.files;
        vi.stubGlobal('fetch', mockDrive.fetchImpl);

        const mockLedgerStore = {
            accounts: signal<Array<IAccount>>([]),
            transactions: signal<Array<ITransaction>>([]),
            categories: signal<Array<ICategory>>([]),
            payees: signal<Array<IPayee>>([]),
            schedules: signal<Array<IRecurringSchedule>>([]),
            isDirty: signal<boolean>(false),
            addAccount: vi.fn(async (acc: IAccount) => {
                addedAccounts.push(acc);
                mockLedgerStore.accounts.update(list => [...list, acc]);
            }),
            purgeAccount: vi.fn(async () => {}),
            addTransaction: vi.fn(async (tx: ITransaction) => {
                addedTransactions.push(tx);
            }),
            getOrCreatePayee: vi.fn(async (name: string) => ({
                id: `payee-${name.toLowerCase().replace(/\s+/g, '-')}`,
                name,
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
                createdAt: '2026-01-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-01-01T00:00:00Z' as ISODateString
            })),
            updatePayee: vi.fn(async (p: IPayee) => {
                updatedPayees.push(p);
            }),
            createCategory: vi.fn(async (name: string, parentId: string | null) => {
                createdCategories.push({ name, parentId });
                const cat: ICategory = {
                    id: `cat-${name.toLowerCase()}`,
                    parentId,
                    name,
                    description: null,
                    isActive: true,
                    createdAt: '2026-01-01T00:00:00Z' as ISODateString,
                    updatedAt: '2026-01-01T00:00:00Z' as ISODateString
                };
                mockLedgerStore.categories.update(list => [...list, cat]);
                return cat;
            }),
            updateCategory: vi.fn(async () => {}),
            addSchedule: vi.fn(async (sched: IRecurringSchedule) => {
                addedSchedules.push(sched);
            }),
            updateSchedule: vi.fn(async () => {}),
            getCategoryAlias: vi.fn(() => null),
            commitToLocal: vi.fn(async () => {})
        };

        const mockUserSettingsStore = {
            settings: signal<Record<string, string>>({}),
            updateSetting: vi.fn(async (key: string, value: string) => {
                updatedSettings.push([key, value]);
            })
        };

        const mockFeatureFlagService = {
            flags: signal<Record<string, boolean>>({ beta: true }),
            toggle: vi.fn((flag: string, val: boolean) => {
                toggledFlags.push([flag, val]);
            })
        };

        TestBed.configureTestingModule({
            providers: [
                ImportExportService,
                { provide: LedgerStore, useValue: mockLedgerStore },
                { provide: UserSettingsStore, useValue: mockUserSettingsStore },
                { provide: FeatureFlagService, useValue: mockFeatureFlagService },
                {
                    provide: AuthService,
                    useValue: { accessToken: signal<string | null>('drive-tok') }
                },
                {
                    provide: SyncService,
                    useValue: { flushPendingUpload: vi.fn(async () => {}) }
                }
            ]
        });

        service = TestBed.inject(ImportExportService);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    describe('explicit passphrase enforcement (no hardcoded path-logic-key fallback)', () => {
        it('rejects empty passphrase on exportToGDrive, verifyExportFolder, importGDriveExportPackage, and consolidateSameDayExports', async () => {
            await expect(service.exportToGDrive('')).rejects.toThrow(/passphrase is required/i);
            await expect(service.verifyExportFolder('f-1', '')).rejects.toThrow(
                /passphrase is required/i
            );
            await expect(
                service.importGDriveExportPackage('f-1', baseImportOptions, [], '')
            ).rejects.toThrow(/passphrase is required/i);
            await expect(service.consolidateSameDayExports('20260810', '')).rejects.toThrow(
                /passphrase is required/i
            );
            await expect(service.consolidateSameDayExports('20260810')).rejects.toThrow(
                /passphrase is required/i
            );
        });
    });

    describe('importGDriveExportPackage round-trip', () => {
        it('generates unique split IDs (no split-0 collisions), creates default splits for L-tag QIF transactions, and restores all ancillary data', async () => {
            const passphrase = 'strong-backup-passphrase';

            const cat: ICategory = {
                id: 'cat-food',
                parentId: null,
                name: 'Food',
                description: 'Groceries and dining',
                isActive: true,
                createdAt: '2026-01-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-01-01T00:00:00Z' as ISODateString
            };
            const payee: IPayee = {
                id: 'payee-trader-joes',
                name: 'Trader Joes',
                address: '123 Main St',
                city: 'Austin',
                state: 'TX',
                zipCode: '78701',
                latitude: null,
                longitude: null,
                website: null,
                phone: null,
                notes: 'Weekly market',
                defaultCategoryId: 'cat-food',
                createdAt: '2026-01-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-01-01T00:00:00Z' as ISODateString
            };
            const schedule: IRecurringSchedule = {
                id: 'sched-rent',
                accountId: 'acc-1',
                payee: 'Landlord',
                amount: 200000 as Cents,
                type: ScheduleType.Debit,
                frequency: Frequency.Monthly,
                paymentMethod: PaymentMethod.ElectronicTransfer,
                startDate: '2026-01-01' as ISODateString,
                endDate: null,
                nextDueDate: '2026-09-01' as ISODateString,
                lastOccurredDate: null,
                memo: 'Rent',
                autoPost: false,
                isActive: true,
                splits: [{ id: 'rs-1', categoryId: null, memo: 'Rent', amount: 200000 as Cents }]
            };

            const account: IAccount = {
                id: 'acc-1',
                name: 'Checking',
                type: AccountType.Checking,
                institutionName: 'Chase',
                openingBalance: 100000 as Cents,
                clearedBalance: 85000 as Cents,
                pendingBalance: 85000 as Cents,
                isActive: true,
                createdAt: '2026-01-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-01-01T00:00:00Z' as ISODateString,
                deletedAt: null
            };

            const pkg = await createExportPackage(
                [
                    {
                        account,
                        transactions: [
                            {
                                id: 'tx-1',
                                accountId: 'acc-1',
                                payeeId: 'payee-trader-joes',
                                date: '2026-08-01' as ISODateString,
                                payee: 'Trader Joes',
                                memo: 'Groceries 1',
                                totalAmount: -5000 as Cents,
                                status: 'cleared' as ITransaction['status'],
                                splits: [
                                    {
                                        id: 'orig-s1',
                                        categoryId: 'cat-food',
                                        memo: 'Groceries 1',
                                        amount: -5000 as Cents
                                    }
                                ],
                                checkNumber: null,
                                importHash: 'h1',
                                createdAt: '2026-08-01T00:00:00Z' as ISODateString,
                                updatedAt: '2026-08-01T00:00:00Z' as ISODateString
                            },
                            {
                                id: 'tx-2',
                                accountId: 'acc-1',
                                payeeId: 'payee-trader-joes',
                                date: '2026-08-02' as ISODateString,
                                payee: 'Trader Joes',
                                memo: 'Groceries 2',
                                totalAmount: -10000 as Cents,
                                status: 'cleared' as ITransaction['status'],
                                splits: [
                                    {
                                        id: 'orig-s2',
                                        categoryId: 'cat-food',
                                        memo: 'Groceries 2',
                                        amount: -10000 as Cents
                                    }
                                ],
                                checkNumber: null,
                                importHash: 'h2',
                                createdAt: '2026-08-02T00:00:00Z' as ISODateString,
                                updatedAt: '2026-08-02T00:00:00Z' as ISODateString
                            }
                        ]
                    }
                ],
                {
                    categories: [cat],
                    payees: [payee],
                    recurringSchedules: [schedule],
                    featureFlags: { smartAlerts: true },
                    userSettings: { theme: 'dark', baseCurrency: 'USD' }
                },
                passphrase
            );

            // Seed mock Drive folder with package files
            pkg.files.forEach((f, idx) => {
                driveFiles.set(`pkg-file-${idx}`, {
                    id: `pkg-file-${idx}`,
                    name: f.filename,
                    mimeType: f.mimeType,
                    parentId: 'folder-1',
                    content: f.encryptedContent,
                    modifiedTime: '2026-08-10T00:00:00Z'
                });
            });

            // Also verify verifyExportFolder passes with openingBalance accounted for!
            const { report } = await service.verifyExportFolder('folder-1', passphrase);
            expect(report.hasCorruption).toBe(false);

            await service.importGDriveExportPackage('folder-1', baseImportOptions, [], passphrase);

            // 1. Account created with openingBalance preserved
            expect(addedAccounts).toHaveLength(1);
            expect(addedAccounts[0]?.openingBalance).toBe(100000);

            // 2. Both transactions imported with default splits from L-tag AND unique split IDs (no 'split-0' collision!)
            expect(addedTransactions).toHaveLength(2);
            const tx1Split = addedTransactions[0]?.splits[0];
            const tx2Split = addedTransactions[1]?.splits[0];
            expect(tx1Split).toBeDefined();
            expect(tx2Split).toBeDefined();
            expect(tx1Split?.id).not.toBe('split-0');
            expect(tx2Split?.id).not.toBe('split-0');
            expect(tx1Split?.id).not.toBe(tx2Split?.id);
            expect(tx1Split?.amount).toBe(-5000);
            expect(tx2Split?.amount).toBe(-10000);
            expect(tx1Split?.categoryId).toBe('cat-food');

            // 3. Full ancillary data restored (categories, payees, schedules, featureFlags, userSettings)
            expect(createdCategories).toEqual([{ name: 'Food', parentId: null }]);
            expect(updatedPayees.some(p => p.name === 'Trader Joes' && p.city === 'Austin')).toBe(
                true
            );
            expect(addedSchedules).toHaveLength(1);
            expect(addedSchedules[0]?.id).toBe('sched-rent');
            expect(toggledFlags).toContainEqual(['smartAlerts', true]);
            expect(updatedSettings).toContainEqual(['theme', 'dark']);
            expect(updatedSettings).toContainEqual(['baseCurrency', 'USD']);
        });
    });

    describe('exportToGDrive', () => {
        it('uploads encrypted package files to a dated Drive folder', async () => {
            const res = await service.exportToGDrive('strong-passphrase-123');

            expect(res.folderName).toMatch(/^\d{8}$/);
            const uploadedNames = Array.from(driveFiles.values()).map(f => f.name);
            expect(uploadedNames).toContain('export_metadata.json');
            expect(uploadedNames).toContain('ancillary_settings.enc');
        });
    });
});
