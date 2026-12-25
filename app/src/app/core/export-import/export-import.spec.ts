import {
    AccountType,
    TransactionStatus,
    type Cents,
    type IAccount,
    type ISODateString,
    type ITransaction,
    type ITransfer
} from '../domain/types';
import { computeSHA256, decryptPayload, encryptPayload } from './crypto/payload-cipher';
import { CorruptionDetector } from './engine/corruption-detector';
import { ExportCleaner } from './engine/export-cleaner';
import { ExportConsolidator } from './engine/export-consolidator';
import { AncillarySerializer } from './serializers/AncillarySerializer';
import { createExportPackage, decryptAncillarySettings } from './services/export-import-core';
import type { IAncillaryPayload } from './types/export-import.types';

describe('ExportImport Module', () => {
    describe('AncillarySerializer Security', () => {
        it('should strictly exclude AI key and sensitive credentials', () => {
            const rawPayload = {
                categories: [],
                payees: [],
                recurringSchedules: [],
                featureFlags: {
                    dev: true,
                    aiApiKey: 'SECRET_AI_KEY_123'
                },
                userSettings: {
                    theme: 'dark',
                    geminiApiKey: 'GEMINI_SECRET_KEY',
                    token: 'OAUTH_TOKEN_SECRET'
                }
            };

            const serialized = AncillarySerializer.serialize(
                rawPayload as unknown as IAncillaryPayload
            );
            expect(serialized).not.toContain('SECRET_AI_KEY_123');
            expect(serialized).not.toContain('GEMINI_SECRET_KEY');
            expect(serialized).not.toContain('OAUTH_TOKEN_SECRET');

            const deserialized = AncillarySerializer.deserialize(serialized);
            expect(deserialized.userSettings.theme).toBe('dark');
            expect(deserialized.userSettings['geminiApiKey']).toBeUndefined();
            expect(deserialized.featureFlags['aiApiKey']).toBeUndefined();
        });
    });

    describe('Payload Cipher & Hashing', () => {
        it('should encrypt and decrypt payloads with PBKDF2 random-salt AES-GCM 256', async () => {
            const text = 'Hello Path Logic Encryption';
            const pass = 'secret-passphrase';

            const encrypted1 = await encryptPayload(text, pass);
            const encrypted2 = await encryptPayload(text, pass);
            expect(encrypted1).not.toBe(text);
            // Random salt + random IV produce unique ciphertexts every time
            expect(encrypted1).not.toBe(encrypted2);

            expect(await decryptPayload(encrypted1, pass)).toBe(text);
            expect(await decryptPayload(encrypted2, pass)).toBe(text);
        });

        it('should reject empty passphrases and wrong passphrases without hardcoded fallbacks', async () => {
            await expect(encryptPayload('data', '')).rejects.toThrow(/passphrase is required/i);
            const encrypted = await encryptPayload('secret', 'correct-pass');
            await expect(decryptPayload(encrypted, '')).rejects.toThrow(/passphrase is required/i);
            await expect(decryptPayload(encrypted, 'wrong-pass')).rejects.toThrow(
                /Decryption failed/i
            );
        });

        it('should compute consistent SHA-256 hashes and handle Uint8Array subarrays accurately', async () => {
            const data = 'Path Logic Checksum';
            const hash1 = await computeSHA256(data);
            const hash2 = await computeSHA256(data);
            expect(hash1).toBe(hash2);
            expect(hash1.length).toBe(64);

            // Subarray test: hash ONLY bytes [3..7], NOT the full underlying ArrayBuffer
            const full = new Uint8Array([0, 1, 2, 10, 20, 30, 40, 99, 100]);
            const sub = full.subarray(3, 7);
            const standalone = new Uint8Array([10, 20, 30, 40]);

            expect(await computeSHA256(sub)).toBe(await computeSHA256(standalone));
            expect(await computeSHA256(sub)).not.toBe(await computeSHA256(full));
        });
    });

    describe('createExportPackage', () => {
        it('avoids filename collisions for same-name accounts, includes openingBalance in balanceCents, and preserves transfers, loanDetails, and creditCardDetails', async () => {
            const acc1: IAccount = {
                id: 'acct-aaa-1111',
                name: 'Checking',
                type: AccountType.Checking,
                institutionName: 'Bank A',
                openingBalance: 10000 as Cents,
                clearedBalance: 15000 as Cents,
                pendingBalance: 15000 as Cents,
                isActive: true,
                createdAt: '2026-01-01' as ISODateString,
                updatedAt: '2026-01-01' as ISODateString,
                deletedAt: null,
                creditCardDetails: {
                    interestRate: 0.2199,
                    creditLimit: 500000 as Cents,
                    promotionalRates: []
                }
            };
            const acc2: IAccount = {
                id: 'acct-bbb-2222',
                name: 'Checking',
                type: AccountType.Mortgage,
                institutionName: 'Bank B',
                openingBalance: -20000000 as Cents,
                clearedBalance: -19900000 as Cents,
                pendingBalance: -19900000 as Cents,
                isActive: true,
                createdAt: '2026-01-01' as ISODateString,
                updatedAt: '2026-01-01' as ISODateString,
                deletedAt: null,
                loanDetails: {
                    originalAmount: 20000000 as Cents,
                    interestRate: 0.06,
                    termMonths: 360,
                    monthlyPayment: 119910 as Cents,
                    paymentDueDay: 1,
                    startDate: '2026-01-01' as ISODateString
                }
            };
            const transfer: ITransfer = {
                id: 'xfer-1',
                date: '2026-08-08' as ISODateString,
                amount: 100000 as Cents,
                fromAccountId: acc1.id,
                toAccountId: acc2.id,
                fromTransactionId: 'tx-1',
                toTransactionId: 'tx-2',
                fromAccountNameSnapshot: 'Checking',
                toAccountNameSnapshot: 'Checking',
                memo: 'Payment',
                createdAt: '2026-08-08' as ISODateString,
                updatedAt: '2026-08-08' as ISODateString,
                deletedAt: null
            };
            const tx1: ITransaction = {
                id: 'tx-1',
                accountId: acc1.id,
                payeeId: 'p1',
                date: '2026-08-08' as ISODateString,
                payee: 'Deposit',
                memo: '',
                totalAmount: 5000 as Cents,
                status: TransactionStatus.Cleared,
                splits: [{ id: 's1', categoryId: null, memo: '', amount: 5000 as Cents }],
                checkNumber: null,
                importHash: 'h1',
                createdAt: '2026-08-08' as ISODateString,
                updatedAt: '2026-08-08' as ISODateString
            };

            const pkg = await createExportPackage(
                [
                    { account: acc1, transactions: [tx1] },
                    { account: acc2, transactions: [] }
                ],
                {
                    categories: [],
                    payees: [],
                    recurringSchedules: [],
                    transfers: [transfer],
                    featureFlags: {},
                    userSettings: {}
                },
                'test-export-pass'
            );

            // Unique filenames despite identical account names
            const meta1 = pkg.metadata.accounts[0]!;
            const meta2 = pkg.metadata.accounts[1]!;
            expect(meta1.snakeCaseFilename).not.toBe(meta2.snakeCaseFilename);
            expect(meta1.balanceCents).toBe(15000); // openingBalance (10000) + tx (5000)
            expect(meta2.balanceCents).toBe(-20000000); // openingBalance (-20000000) + 0
            expect(meta1.creditCardDetails?.creditLimit).toBe(500000);
            expect(meta2.loanDetails?.termMonths).toBe(360);

            // Ancillary file preserves transfers, loanDetails, and creditCardDetails
            const ancFile = pkg.files.find(f => f.filename === 'ancillary_settings.enc');
            expect(ancFile).toBeDefined();
            const ancillary = await decryptAncillarySettings(
                ancFile!.encryptedContent,
                'test-export-pass'
            );
            expect(ancillary.transfers).toHaveLength(1);
            expect(ancillary.transfers?.[0]?.id).toBe('xfer-1');
            expect(ancillary.loanDetails?.[acc2.id]?.termMonths).toBe(360);
            expect(ancillary.creditCardDetails?.[acc1.id]?.creditLimit).toBe(500000);
        });
    });

    describe('ExportCleaner Retention Rules', () => {
        it('should identify old packages for deletion based on keepLatestCount', () => {
            const folders = [
                {
                    folderId: 'f1',
                    folderName: '20260808_01',
                    createdAt: '2026-08-08T10:00:00.000Z'
                },
                {
                    folderId: 'f2',
                    folderName: '20260808_02',
                    createdAt: '2026-08-08T12:00:00.000Z'
                },
                { folderId: 'f3', folderName: '20260808_03', createdAt: '2026-08-08T14:00:00.000Z' }
            ];

            const toDelete = ExportCleaner.evaluateRetentionPolicy(folders, { keepLatestCount: 2 });
            expect(toDelete).toEqual(['f1']);
        });
    });

    describe('ExportConsolidator Diffing', () => {
        const makePkg = (
            folderName: string,
            createdAt: string,
            transactions: Array<ITransaction>
        ) => ({
            folderName,
            metadata: {
                exportId: `e-${folderName}`,
                createdAt,
                appVersion: '0.1.0',
                coreVersion: '0.1.0',
                accounts: [],
                ancillaryFile: {
                    filename: 'anc.enc',
                    sha256: 'a',
                    algorithm: 'AES-GCM-256' as const
                },
                overallChecksum: 'chk'
            },
            accounts: [
                {
                    account: {
                        id: 'acc1',
                        name: 'Checking',
                        type: AccountType.Checking,
                        institutionName: 'Bank',
                        clearedBalance: 1000,
                        pendingBalance: 1000,
                        isActive: true,
                        createdAt: '2026-01-01',
                        updatedAt: '2026-01-01',
                        deletedAt: null
                    },
                    transactions
                }
            ],
            ancillaryPayload: {
                categories: [],
                payees: [],
                recurringSchedules: [],
                featureFlags: { flag1: true },
                userSettings: {}
            }
        });

        const makeTx = (id: string, memo: string = ''): ITransaction => ({
            id,
            accountId: 'acc1',
            payeeId: 'p1',
            date: '2026-08-08',
            payee: 'Starbucks',
            memo,
            totalAmount: -500,
            status: TransactionStatus.Cleared,
            splits: [{ id: `s-${id}`, categoryId: null, memo, amount: -500 }],
            checkNumber: null,
            importHash: 'same-hash',
            createdAt: '2026-08-08',
            updatedAt: '2026-08-08'
        });

        it('preserves legitimate identical same-day transactions when IDs are present and merges updates across packages', () => {
            const pkg1 = makePkg('20260808_01', '2026-08-08T08:00:00.000Z', [
                makeTx('tx-1', 'Morning coffee'),
                makeTx('tx-2', 'Afternoon coffee')
            ]);
            const pkg2 = makePkg('20260808_02', '2026-08-08T14:00:00.000Z', [
                makeTx('tx-1', 'Morning coffee updated'),
                makeTx('tx-2', 'Afternoon coffee')
            ]);

            const consolidated = ExportConsolidator.consolidateSameDayExports(
                [pkg1, pkg2],
                '20260808'
            );
            expect(consolidated.mergedAccountCount).toBe(1);
            expect(consolidated.mergedTransactionCount).toBe(2);
            expect(consolidated.accounts[0]?.transactions.find(t => t.id === 'tx-1')?.memo).toBe(
                'Morning coffee updated'
            );
        });

        it('preserves legitimate identical same-day QIF transactions without IDs using occurrence-indexed hashes', () => {
            const pkg1 = makePkg('20260808_01', '2026-08-08T08:00:00.000Z', [
                makeTx('', 'Coffee 1'),
                makeTx('', 'Coffee 2')
            ]);
            const pkg2 = makePkg('20260808_02', '2026-08-08T14:00:00.000Z', [
                makeTx('', 'Coffee 1'),
                makeTx('', 'Coffee 2'),
                makeTx('', 'Coffee 3')
            ]);

            const consolidated = ExportConsolidator.consolidateSameDayExports(
                [pkg1, pkg2],
                '20260808'
            );
            expect(consolidated.mergedTransactionCount).toBe(3);
        });
    });

    describe('CorruptionDetector Integrity', () => {
        it('should detect checksum mismatch', async () => {
            const metadata = {
                exportId: 'e1',
                createdAt: '2026-08-08',
                appVersion: '0.1.0',
                coreVersion: '0.1.0',
                accounts: [
                    {
                        id: 'acc1',
                        name: 'Checking',
                        type: AccountType.Checking,
                        snakeCaseFilename: 'checking.qif.enc',
                        transactionCount: 1,
                        balanceCents: 1000,
                        sha256: 'EXPECTED_HASH'
                    }
                ],
                ancillaryFile: {
                    filename: 'anc.enc',
                    sha256: 'xyz',
                    algorithm: 'AES-GCM-256' as const
                },
                overallChecksum: 'master'
            };

            const files = [{ filename: 'checking.qif.enc', encryptedContent: 'CORRUPTED_CONTENT' }];

            const report = await CorruptionDetector.verifyExportIntegrity(metadata, files);
            expect(report.hasCorruption).toBe(true);
            expect(report.invalidChecksumFiles).toContain('checking.qif.enc');
        });
    });
});
