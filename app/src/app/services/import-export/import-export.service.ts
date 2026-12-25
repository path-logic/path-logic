import type { WritableSignal } from '@angular/core';
import { inject, Injectable, signal } from '@angular/core';
import type {
    ICategory,
    IPayee,
    ISODateString,
    ISplit,
    ITransaction,
    ITransfer
} from '../../core/domain/types';
import { TransactionStatus } from '../../core/domain/types';
import { generateImportHash } from '../../core/engine/hashing';
import {
    CorruptionDetector,
    createExportPackage,
    decryptAncillarySettings,
    decryptPayload,
    ExportCleaner,
    ExportConsolidator,
    type IAncillaryPayload,
    type IConsolidatedOutputPackage,
    type ICorruptionReport,
    type IExportFolderSummary,
    type IExportMetadata,
    type IImportOptions,
    type IRecoveryAction,
    type IRetentionPolicy
} from '../../core/export-import';
import { QIFParser } from '../../core/parsers/QIFParser';
import {
    createExportPackageFolder,
    deleteExportPackageFolder,
    downloadExportFileContent,
    listExportPackageFolders,
    listFilesInPackageFolder,
    uploadExportFileToFolder
} from '../../lib/storage/GoogleDriveAdapter';
import {
    getAllCategories,
    getAllPayees,
    getDb,
    insertCategory,
    insertPayee,
    insertTransfer
} from '../../lib/storage/SQLiteAdapter';
import { AuthService } from '../auth/auth.service';
import { FeatureFlagService } from '../feature-flag/feature-flag.service';
import { LedgerStore } from '../ledger-store/ledger.store';
import { SyncService } from '../sync/sync.service';
import { UserSettingsStore } from '../user-settings-store/user-settings.store';

@Injectable({ providedIn: 'root' })
export class ImportExportService {
    private readonly ledgerStore: LedgerStore = inject(LedgerStore);
    private readonly userSettingsStore: UserSettingsStore = inject(UserSettingsStore);
    private readonly featureFlagService: FeatureFlagService = inject(FeatureFlagService);
    private readonly authService: AuthService = inject(AuthService);
    private readonly syncService: SyncService = inject(SyncService);

    readonly isExporting: WritableSignal<boolean> = signal<boolean>(false);
    readonly isImporting: WritableSignal<boolean> = signal<boolean>(false);
    readonly isScanning: WritableSignal<boolean> = signal<boolean>(false);

    private getAccessToken(): string {
        const token = this.authService.accessToken();
        if (!token) {
            throw new Error('Google Drive access token not available. Please sign in.');
        }
        return token;
    }

    private requirePassphrase(passphrase: string | undefined): string {
        if (!passphrase || passphrase.trim().length === 0) {
            throw new Error(
                'An encryption passphrase is required for backup export/import operations.'
            );
        }
        return passphrase;
    }

    private makeUniqueId(prefix: string): string {
        if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
            return `${prefix}-${crypto.randomUUID()}`;
        }
        return `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
    }

    private resolveCategoryId(rawCategory: string | null): string | null {
        if (!rawCategory || rawCategory.trim().length === 0) return null;
        const trimmed = rawCategory.trim();
        const categories = this.ledgerStore.categories();

        const byId = categories.find(c => c.id === trimmed);
        if (byId) return byId.id;

        const lower = trimmed.toLowerCase();
        const byName = categories.find(c => c.name.toLowerCase() === lower);
        if (byName) return byName.id;

        if (typeof this.ledgerStore.getCategoryAlias === 'function') {
            try {
                const aliasId = this.ledgerStore.getCategoryAlias(trimmed);
                if (aliasId) return aliasId;
            } catch {
                // DB may not be initialized in isolated unit tests
            }
        }

        return trimmed;
    }

    private stripLeadingQifAccountBlock(qif: string): string {
        const trimmed = qif.trimStart();
        if (!trimmed.startsWith('!Account')) return qif;
        const lines = trimmed.split(/\r?\n/);
        let idx = 1;
        while (idx < lines.length && lines[idx]?.trim() !== '^') {
            idx++;
        }
        if (idx < lines.length && lines[idx]?.trim() === '^') {
            return lines
                .slice(idx + 1)
                .join('\n')
                .trimStart();
        }
        return qif;
    }

    private readAllActiveTransfers(): Array<ITransfer> {
        const db = getDb();
        if (!db) return [];

        const res = db.exec(
            `SELECT id, date, amount, fromAccountId, toAccountId, fromTransactionId, toTransactionId,
                    fromAccountNameSnapshot, toAccountNameSnapshot, memo, createdAt, updatedAt, deletedAt
             FROM transfers
             WHERE isDeleted = 0`
        );
        const first = res[0];
        if (!first) return [];

        return first.values.map(row => ({
            id: String(row[0] ?? ''),
            date: String(row[1] ?? '') as ISODateString,
            amount: Number(row[2] ?? 0),
            fromAccountId: String(row[3] ?? ''),
            toAccountId: String(row[4] ?? ''),
            fromTransactionId: String(row[5] ?? ''),
            toTransactionId: String(row[6] ?? ''),
            fromAccountNameSnapshot: String(row[7] ?? ''),
            toAccountNameSnapshot: String(row[8] ?? ''),
            memo: String(row[9] ?? ''),
            createdAt: String(row[10] ?? '') as ISODateString,
            updatedAt: String(row[11] ?? '') as ISODateString,
            deletedAt: row[12] !== null && row[12] !== undefined ? String(row[12]) : null
        }));
    }

    private sortCategoriesParentsFirst(categories: Array<ICategory>): Array<ICategory> {
        const byId = new Map<string, ICategory>(categories.map(c => [c.id, c]));
        const visited = new Set<string>();
        const ordered: Array<ICategory> = [];

        const visit = (cat: ICategory): void => {
            if (visited.has(cat.id)) return;
            visited.add(cat.id);
            if (cat.parentId && byId.has(cat.parentId)) {
                const parent = byId.get(cat.parentId);
                if (parent) visit(parent);
            }
            ordered.push(cat);
        };

        for (const cat of categories) {
            visit(cat);
        }
        return ordered;
    }

    private async restoreAncillaryPreAccountData(
        ancillaryPayload: IAncillaryPayload,
        options: IImportOptions
    ): Promise<void> {
        const isOverwrite = options.settings.mode === 'overwrite';
        const db = getDb();

        // 1. Categories
        if (options.settings.categories && ancillaryPayload.categories?.length) {
            const orderedCategories = this.sortCategoriesParentsFirst(ancillaryPayload.categories);
            const existingById = new Map<string, ICategory>(
                this.ledgerStore.categories().map(c => [c.id, c])
            );
            let insertedDirect = false;

            for (const cat of orderedCategories) {
                if (existingById.has(cat.id)) {
                    if (isOverwrite) {
                        await this.ledgerStore.updateCategory(cat);
                    }
                } else if (db) {
                    insertCategory(cat);
                    existingById.set(cat.id, cat);
                    insertedDirect = true;
                } else {
                    const created = await this.ledgerStore.createCategory(cat.name, cat.parentId);
                    existingById.set(created.id, created);
                }
            }

            if (insertedDirect) {
                this.ledgerStore.categories.set(getAllCategories());
                await this.ledgerStore.commitToLocal();
                this.ledgerStore.isDirty.set(true);
            }
        }

        // 2. Payees
        if (options.settings.payees && ancillaryPayload.payees?.length) {
            const existingById = new Map<string, IPayee>(
                this.ledgerStore.payees().map(p => [p.id, p])
            );
            const existingByName = new Map<string, IPayee>(
                this.ledgerStore.payees().map(p => [p.name.toLowerCase(), p])
            );
            let insertedDirect = false;

            for (const payee of ancillaryPayload.payees) {
                const matched =
                    existingById.get(payee.id) ?? existingByName.get(payee.name.toLowerCase());
                if (matched) {
                    if (isOverwrite) {
                        await this.ledgerStore.updatePayee({ ...payee, id: matched.id });
                    }
                } else if (db) {
                    insertPayee(payee);
                    existingById.set(payee.id, payee);
                    existingByName.set(payee.name.toLowerCase(), payee);
                    insertedDirect = true;
                } else {
                    const created = await this.ledgerStore.getOrCreatePayee(payee.name);
                    await this.ledgerStore.updatePayee({ ...created, ...payee, id: created.id });
                }
            }

            if (insertedDirect) {
                this.ledgerStore.payees.set(getAllPayees());
                await this.ledgerStore.commitToLocal();
                this.ledgerStore.isDirty.set(true);
            }
        }

        // 3. Feature Flags
        if (options.settings.featureFlags && ancillaryPayload.featureFlags) {
            for (const [flag, val] of Object.entries(ancillaryPayload.featureFlags)) {
                this.featureFlagService.toggle(flag, val);
            }
        }

        // 4. User Settings
        if (options.settings.userSettings && ancillaryPayload.userSettings) {
            const currentSettings = this.userSettingsStore.settings();
            for (const [key, rawVal] of Object.entries(ancillaryPayload.userSettings)) {
                if (rawVal === undefined || rawVal === null) continue;
                const stringVal = typeof rawVal === 'string' ? rawVal : JSON.stringify(rawVal);
                if (isOverwrite || currentSettings[key] === undefined) {
                    await this.userSettingsStore.updateSetting(key, stringVal);
                }
            }
        }
    }

    private async restoreAncillaryPostAccountData(
        ancillaryPayload: IAncillaryPayload,
        options: IImportOptions
    ): Promise<void> {
        const isOverwrite = options.settings.mode === 'overwrite';

        // 5. Recurring Schedules (after accounts exist)
        if (options.settings.recurringSchedules && ancillaryPayload.recurringSchedules?.length) {
            const existingIds = new Set(this.ledgerStore.schedules().map(s => s.id));
            for (const sched of ancillaryPayload.recurringSchedules) {
                if (existingIds.has(sched.id)) {
                    if (isOverwrite) {
                        await this.ledgerStore.updateSchedule(sched);
                    }
                } else {
                    await this.ledgerStore.addSchedule(sched);
                    existingIds.add(sched.id);
                }
            }
        }

        // 6. Transfers (preserve linked transfer records when DB is active)
        const db = getDb();
        if (db && ancillaryPayload.transfers?.length) {
            let insertedTransfer = false;
            for (const transfer of ancillaryPayload.transfers) {
                const exists = db.exec('SELECT id FROM transfers WHERE id = ?', [transfer.id]);
                if (!exists[0] || exists[0].values.length === 0) {
                    insertTransfer(transfer);
                    insertedTransfer = true;
                }
            }
            if (insertedTransfer) {
                await this.ledgerStore.commitToLocal();
                this.ledgerStore.isDirty.set(true);
            }
        }
    }

    /**
     * Exports current ledger data and ancillary settings to a new GDrive package folder.
     */
    async exportToGDrive(passphrase: string): Promise<{ folderName: string }> {
        const validPassphrase = this.requirePassphrase(passphrase);
        const accessToken = this.getAccessToken();

        this.isExporting.set(true);

        try {
            const accounts = this.ledgerStore.accounts();
            const accountData = accounts.map(acc => ({
                account: acc,
                transactions: this.ledgerStore.transactions().filter(tx => tx.accountId === acc.id)
            }));

            const transfers = this.readAllActiveTransfers();

            const ancillaryData = {
                categories: this.ledgerStore.categories(),
                payees: this.ledgerStore.payees(),
                recurringSchedules: this.ledgerStore.schedules(),
                transfers,
                featureFlags: this.featureFlagService.flags(),
                userSettings: this.userSettingsStore.settings() as unknown as Record<
                    string,
                    unknown
                >
            };

            const pkg = await createExportPackage(accountData, ancillaryData, validPassphrase);

            // Generate YYYYMMDD folder name
            const now = new Date();
            const dateStr = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}`;

            const folder = await createExportPackageFolder(accessToken, dateStr);

            for (const file of pkg.files) {
                await uploadExportFileToFolder(
                    accessToken,
                    folder.id,
                    file.filename,
                    file.mimeType,
                    file.encryptedContent
                );
            }

            return { folderName: folder.name };
        } finally {
            this.isExporting.set(false);
        }
    }

    /**
     * Scans GDrive appDataFolder for all available export packages and parses metadata.
     */
    async scanGDriveExports(): Promise<Array<IExportFolderSummary>> {
        const token = this.authService.accessToken();
        if (!token) return [];

        this.isScanning.set(true);

        try {
            const folders = await listExportPackageFolders(token);
            const result: Array<IExportFolderSummary> = [];

            for (const folder of folders) {
                const files = await listFilesInPackageFolder(token, folder.id);
                const metaFile = files.find(f => f.name === 'export_metadata.json');

                let metadata: IExportMetadata | undefined;
                if (metaFile) {
                    try {
                        const metaJson = await downloadExportFileContent(token, metaFile.id);
                        metadata = JSON.parse(metaJson) as IExportMetadata;
                    } catch {
                        // Ignore parse error
                    }
                }

                const folderSummary: IExportFolderSummary = {
                    folderId: folder.id,
                    folderName: folder.name
                };
                if (folder.modifiedTime) folderSummary.createdAt = folder.modifiedTime;
                if (metadata) folderSummary.metadata = metadata;

                result.push(folderSummary);
            }

            return result;
        } finally {
            this.isScanning.set(false);
        }
    }

    /**
     * Verifies binary checksums and parse integrity of a specific GDrive export folder.
     */
    async verifyExportFolder(
        folderId: string,
        passphrase: string
    ): Promise<{ metadata: IExportMetadata; report: ICorruptionReport }> {
        const validPassphrase = this.requirePassphrase(passphrase);
        const accessToken = this.getAccessToken();

        const files = await listFilesInPackageFolder(accessToken, folderId);
        const metaFile = files.find(f => f.name === 'export_metadata.json');
        if (!metaFile) throw new Error('Missing export_metadata.json in package folder');

        const metaJson = await downloadExportFileContent(accessToken, metaFile.id);
        const metadata = JSON.parse(metaJson) as IExportMetadata;

        const downloadedFiles: Array<{
            filename: string;
            encryptedContent: string;
            decryptedContent?: string;
        }> = [];

        for (const file of files) {
            if (file.name === 'export_metadata.json') continue;

            const encryptedContent = await downloadExportFileContent(accessToken, file.id);
            let decryptedContent: string | undefined;

            try {
                decryptedContent = await decryptPayload(encryptedContent, validPassphrase);
            } catch {
                // Decryption failure recorded by omitting decryptedContent (surfaced if checksum/decrypt fails)
            }

            const item: {
                filename: string;
                encryptedContent: string;
                decryptedContent?: string;
            } = {
                filename: file.name,
                encryptedContent
            };
            if (decryptedContent !== undefined) {
                item.decryptedContent = decryptedContent;
            }

            downloadedFiles.push(item);
        }

        const report = await CorruptionDetector.verifyExportIntegrity(metadata, downloadedFiles);
        return { metadata, report };
    }

    /**
     * Executes granular package import into LedgerStore and UserSettingsStore.
     */
    async importGDriveExportPackage(
        folderId: string,
        options: IImportOptions,
        recoveryActions: Array<IRecoveryAction> = [],
        passphrase?: string
    ): Promise<void> {
        const validPassphrase = this.requirePassphrase(passphrase);
        const accessToken = this.getAccessToken();

        this.isImporting.set(true);

        try {
            const files = await listFilesInPackageFolder(accessToken, folderId);
            const metaFile = files.find(f => f.name === 'export_metadata.json');
            if (!metaFile) {
                throw new Error(
                    'Missing metadata file: export_metadata.json was not found in package folder.'
                );
            }

            const metaJson = await downloadExportFileContent(accessToken, metaFile.id);
            let metadata: IExportMetadata;
            try {
                metadata = JSON.parse(metaJson) as IExportMetadata;
            } catch {
                throw new Error(
                    'Corrupted metadata file: export_metadata.json contains invalid JSON data.'
                );
            }

            const recoveryMap = new Map<string, IRecoveryAction>();
            for (const act of recoveryActions) {
                recoveryMap.set(act.accountId, act);
            }

            // 1. Decrypt and restore pre-account Ancillary Data (categories, payees, feature flags, user settings)
            let ancillaryPayload: IAncillaryPayload | null = null;
            if (metadata.ancillaryFile) {
                const ancFile = files.find(f => f.name === metadata.ancillaryFile.filename);
                if (ancFile) {
                    const encryptedText = await downloadExportFileContent(accessToken, ancFile.id);
                    ancillaryPayload = await decryptAncillarySettings(
                        encryptedText,
                        validPassphrase
                    );
                    await this.restoreAncillaryPreAccountData(ancillaryPayload, options);
                }
            }

            // 2. Process Account Purges if requested
            if (options.accountImportMode === 'overwrite_all') {
                for (const acc of this.ledgerStore.accounts()) {
                    await this.ledgerStore.purgeAccount(acc.id);
                }
            } else if (options.existingAccountIdsToDelete.length > 0) {
                for (const accId of options.existingAccountIdsToDelete) {
                    await this.ledgerStore.purgeAccount(accId);
                }
            }

            // 3. Process Account & QIF Imports
            const selectedSet = new Set(options.selectedAccountIdsToImport);
            const parser = new QIFParser();

            for (const accMeta of metadata.accounts || []) {
                if (!selectedSet.has(accMeta.id)) continue;

                const qifFile = files.find(f => f.name === accMeta.snakeCaseFilename);
                if (!qifFile) {
                    throw new Error(
                        `Missing account file: '${accMeta.snakeCaseFilename}' for account '${accMeta.name}' was not found in package folder.`
                    );
                }

                const encryptedText = await downloadExportFileContent(accessToken, qifFile.id);
                const decryptedQif = await decryptPayload(encryptedText, validPassphrase);
                const parseResult = parser.parse(this.stripLeadingQifAccountBlock(decryptedQif));

                if (parseResult.errors && parseResult.errors.length > 0) {
                    const firstErr = parseResult.errors[0]?.message || 'Invalid QIF file format';
                    throw new Error(`QIF Parse Error in account '${accMeta.name}': ${firstErr}`);
                }

                // Check or create target account
                let targetAccount = this.ledgerStore.accounts().find(a => a.id === accMeta.id);
                if (!targetAccount) {
                    const loanDetails =
                        accMeta.loanDetails ?? ancillaryPayload?.loanDetails?.[accMeta.id];
                    const creditCardDetails =
                        accMeta.creditCardDetails ??
                        ancillaryPayload?.creditCardDetails?.[accMeta.id];

                    targetAccount = {
                        id: accMeta.id,
                        name: accMeta.name,
                        type: accMeta.type,
                        institutionName: 'Imported Institution',
                        clearedBalance: accMeta.balanceCents,
                        pendingBalance: accMeta.balanceCents,
                        ...(accMeta.openingBalance !== undefined
                            ? { openingBalance: accMeta.openingBalance }
                            : {}),
                        ...(loanDetails ? { loanDetails } : {}),
                        ...(creditCardDetails ? { creditCardDetails } : {}),
                        isActive: true,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                        deletedAt: null
                    };
                    await this.ledgerStore.addAccount(targetAccount);
                }

                const importedTxs: Array<ITransaction> = [];

                for (const pTx of parseResult.transactions) {
                    const payeeObj = await this.ledgerStore.getOrCreatePayee(
                        pTx.payee || 'Imported Payee'
                    );
                    const txId = this.makeUniqueId('imported');

                    const splits: Array<ISplit> =
                        pTx.splits.length > 0
                            ? pTx.splits.map((s, idx) => ({
                                  id: `${txId}-split-${idx}`,
                                  categoryId: this.resolveCategoryId(s.category),
                                  memo: s.memo || '',
                                  amount: s.amount
                              }))
                            : [
                                  {
                                      id: `${txId}-split-0`,
                                      categoryId: this.resolveCategoryId(pTx.category),
                                      memo: pTx.memo || '',
                                      amount: pTx.amount
                                  }
                              ];

                    importedTxs.push({
                        id: txId,
                        accountId: accMeta.id,
                        payeeId: payeeObj.id,
                        date: pTx.date,
                        payee: pTx.payee || 'Imported Payee',
                        memo: pTx.memo || '',
                        totalAmount: pTx.amount,
                        status: TransactionStatus.Cleared,
                        splits,
                        checkNumber: pTx.checkNumber || null,
                        importHash: generateImportHash(pTx.date, pTx.amount, pTx.payee || ''),
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    });
                }

                // Check for Corruption Recovery Adjustment
                const recovery = recoveryMap.get(accMeta.id);
                if (recovery && recovery.reconciliationAdjustmentCents !== 0) {
                    const recPayee = await this.ledgerStore.getOrCreatePayee(
                        'Reconciliation Adjustment (Import Recovery)'
                    );
                    const nowIso = new Date().toISOString();
                    const recTxId = this.makeUniqueId('recovery-adj');

                    importedTxs.push({
                        id: recTxId,
                        accountId: accMeta.id,
                        payeeId: recPayee.id,
                        date: nowIso.split('T')[0] ?? '2026-08-08',
                        payee: 'Reconciliation Adjustment (Import Recovery)',
                        memo:
                            recovery.reconciliationMemo ||
                            'Automated reconciliation balancing entry for dropped corrupted records',
                        totalAmount: recovery.reconciliationAdjustmentCents,
                        status: TransactionStatus.Reconciled,
                        splits: [
                            {
                                id: `${recTxId}-split-0`,
                                categoryId: null,
                                amount: recovery.reconciliationAdjustmentCents,
                                memo: 'Recovery adjustment'
                            }
                        ],
                        checkNumber: null,
                        importHash: generateImportHash(
                            nowIso.split('T')[0] ?? '2026-08-08',
                            recovery.reconciliationAdjustmentCents,
                            'Reconciliation Adjustment'
                        ),
                        createdAt: nowIso,
                        updatedAt: nowIso
                    });
                }

                for (const tx of importedTxs) {
                    await this.ledgerStore.addTransaction(tx);
                }
            }

            // 4. Restore post-account Ancillary Data (recurring schedules, transfers)
            if (ancillaryPayload) {
                await this.restoreAncillaryPostAccountData(ancillaryPayload, options);
            }

            await this.syncService.flushPendingUpload().catch(err => {
                console.error(
                    '[ImportExportService] Failed to flush Drive upload post-import:',
                    err
                );
            });
        } finally {
            this.isImporting.set(false);
        }
    }

    /**
     * Consolidates same-day exports on Google Drive.
     */
    async consolidateSameDayExports(
        targetDateStr: string,
        passphrase?: string
    ): Promise<IConsolidatedOutputPackage> {
        const validPassphrase = this.requirePassphrase(passphrase);
        const accessToken = this.getAccessToken();

        const allFolders = await listExportPackageFolders(accessToken);
        const matchingFolders = allFolders.filter(f => f.name.startsWith(targetDateStr));

        if (matchingFolders.length < 2) {
            throw new Error(
                `At least 2 exports on ${targetDateStr} are required for consolidation.`
            );
        }

        const packageContents = [];
        for (const folder of matchingFolders) {
            const files = await listFilesInPackageFolder(accessToken, folder.id);
            const metaFile = files.find(f => f.name === 'export_metadata.json');
            if (!metaFile) continue;

            const metaJson = await downloadExportFileContent(accessToken, metaFile.id);
            const metadata = JSON.parse(metaJson) as IExportMetadata;

            let ancillaryPayload: IAncillaryPayload = {
                categories: [],
                payees: [],
                recurringSchedules: [],
                featureFlags: {},
                userSettings: {}
            };
            if (metadata.ancillaryFile) {
                const ancFile = files.find(f => f.name === metadata.ancillaryFile.filename);
                if (ancFile) {
                    const encryptedAnc = await downloadExportFileContent(accessToken, ancFile.id);
                    ancillaryPayload = await decryptAncillarySettings(
                        encryptedAnc,
                        validPassphrase
                    );
                }
            }

            const parser = new QIFParser();
            const accounts = [];

            for (const accMeta of metadata.accounts || []) {
                const qifFile = files.find(f => f.name === accMeta.snakeCaseFilename);
                if (!qifFile) continue;

                const encryptedText = await downloadExportFileContent(accessToken, qifFile.id);
                const decryptedQif = await decryptPayload(encryptedText, validPassphrase);
                const parseResult = parser.parse(this.stripLeadingQifAccountBlock(decryptedQif));

                const txList: Array<ITransaction> = [];
                for (const pTx of parseResult.transactions) {
                    const splitPrefix = this.makeUniqueId('consolidate');
                    const splits: Array<ISplit> =
                        pTx.splits.length > 0
                            ? pTx.splits.map((s, idx) => ({
                                  id: `${splitPrefix}-split-${idx}`,
                                  categoryId: s.category || null,
                                  memo: s.memo || '',
                                  amount: s.amount
                              }))
                            : [
                                  {
                                      id: `${splitPrefix}-split-0`,
                                      categoryId: pTx.category || null,
                                      memo: pTx.memo || '',
                                      amount: pTx.amount
                                  }
                              ];

                    // Leave id empty for QIF-parsed records so ExportConsolidator deduplicates
                    // via occurrence-indexed hash across same-day exports without dropping identical txs
                    txList.push({
                        id: '',
                        accountId: accMeta.id,
                        payeeId: 'imported-payee',
                        date: pTx.date,
                        payee: pTx.payee || 'Payee',
                        memo: pTx.memo || '',
                        totalAmount: pTx.amount,
                        status: TransactionStatus.Cleared,
                        splits,
                        checkNumber: pTx.checkNumber || null,
                        importHash: generateImportHash(pTx.date, pTx.amount, pTx.payee || ''),
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString()
                    });
                }

                const loanDetails =
                    accMeta.loanDetails ?? ancillaryPayload.loanDetails?.[accMeta.id];
                const creditCardDetails =
                    accMeta.creditCardDetails ?? ancillaryPayload.creditCardDetails?.[accMeta.id];

                accounts.push({
                    account: {
                        id: accMeta.id,
                        name: accMeta.name,
                        type: accMeta.type,
                        institutionName: 'Institution',
                        clearedBalance: accMeta.balanceCents,
                        pendingBalance: accMeta.balanceCents,
                        ...(accMeta.openingBalance !== undefined
                            ? { openingBalance: accMeta.openingBalance }
                            : {}),
                        ...(loanDetails ? { loanDetails } : {}),
                        ...(creditCardDetails ? { creditCardDetails } : {}),
                        isActive: true,
                        createdAt: new Date().toISOString(),
                        updatedAt: new Date().toISOString(),
                        deletedAt: null
                    },
                    transactions: txList
                });
            }

            packageContents.push({
                folderName: folder.name,
                metadata,
                accounts,
                ancillaryPayload
            });
        }

        const consolidated = ExportConsolidator.consolidateSameDayExports(
            packageContents,
            targetDateStr
        );

        const accountData = consolidated.accounts.map(a => ({
            account: a.account,
            transactions: a.transactions
        }));

        const newPkg = await createExportPackage(
            accountData,
            consolidated.ancillaryPayload,
            validPassphrase
        );

        const newFolder = await createExportPackageFolder(
            accessToken,
            `${targetDateStr}_consolidated`
        );
        for (const file of newPkg.files) {
            await uploadExportFileToFolder(
                accessToken,
                newFolder.id,
                file.filename,
                file.mimeType,
                file.encryptedContent
            );
        }

        return consolidated;
    }

    /**
     * Purges old exports based on retention policy.
     */
    async cleanupExportsByPolicy(policy: IRetentionPolicy): Promise<Array<string>> {
        const accessToken = this.getAccessToken();

        const folders = await this.scanGDriveExports();
        const folderIdsToDelete = ExportCleaner.evaluateRetentionPolicy(folders, policy);

        for (const folderId of folderIdsToDelete) {
            await deleteExportPackageFolder(accessToken, folderId);
        }

        return folderIdsToDelete;
    }

    /**
     * Deletes a specific export folder by folder ID.
     */
    async deleteExportFolder(folderId: string): Promise<void> {
        const accessToken = this.getAccessToken();
        await deleteExportPackageFolder(accessToken, folderId);
    }
}
