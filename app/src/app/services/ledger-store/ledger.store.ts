import type { WritableSignal } from '@angular/core';
import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import type {
    IAccount,
    ICategory,
    IParsedTransaction,
    IPayee,
    IRecurringSchedule,
    ISODateString,
    ITransaction,
    ITransfer
} from '@core';
import { TransactionStatus } from '@core';

import { encryptDatabase } from '../../lib/crypto/encryption';
import type { ILockStatus } from '../../lib/storage/GoogleDriveAdapter';
import { saveLocalSnapshot } from '../../lib/storage/LocalPersistenceAdapter';
import {
    applyReconciliationBatch,
    deleteCategory,
    deleteRecurringSchedule,
    deleteTransaction,
    exportDatabase,
    getAllAccounts,
    getAllCategories,
    getAllPayees,
    getAllRecurringSchedules,
    getAllTransactions,
    getCategoryAlias,
    getDb,
    getPayeeByName,
    getTrashedAccounts,
    initDatabase,
    insertAccount,
    insertCategory,
    insertPayee,
    insertRecurringSchedule,
    insertTransaction,
    insertTransactions,
    insertTransferAtomic,
    loadDatabase,
    mergePayeesInDb,
    purgeAccountCascade,
    purgeAllTrashedAccounts,
    resetDatabase,
    restoreAccountCascade,
    softDeleteAccountCascade,
    updateAccount,
    updateCategory,
    updatePayee,
    updateRecurringSchedule,
    updateTransaction,
    upsertCategoryAlias
} from '../../lib/storage/SQLiteAdapter';
import type { ITransactionConflict } from '../../lib/sync/MergeEngine';
import {
    type IReconciliationMatch,
    ReconciliationEngine
} from '../../lib/sync/ReconciliationEngine';

export interface ILedgerLocalPersistenceOps {
    saveLocalSnapshot: typeof saveLocalSnapshot;
}

export const LEDGER_LOCAL_PERSISTENCE_OPS = new InjectionToken<ILedgerLocalPersistenceOps>(
    'LEDGER_LOCAL_PERSISTENCE_OPS',
    {
        providedIn: 'root',
        factory: (): ILedgerLocalPersistenceOps => ({
            saveLocalSnapshot
        })
    }
);

/**
 * Sync status values:
 *   synced        — local and Drive are in sync
 *   uploading     — writing local snapshot to Drive
 *   downloading   — fetching Drive snapshot (new device or Drive is newer)
 *   merging       — merge engine running after download
 *   pending-local — no Drive token; data is local-only
 *   error         — Drive operation failed
 */
export type SyncStatus =
    | 'synced'
    | 'uploading'
    | 'downloading'
    | 'merging'
    | 'pending-local'
    | 'error';

/**
 * Angular signal-based ledger store.
 * Replaces the Zustand `useLedgerStore` with Angular signals.
 *
 * All state is reactive via signals. Mutations happen through methods
 * that write to SQLite, then immediately commit to IndexedDB, then
 * set isDirty to trigger background Drive upload.
 */
@Injectable({ providedIn: 'root' })
export class LedgerStore {
    private readonly localPersistenceOps: ILedgerLocalPersistenceOps = inject(
        LEDGER_LOCAL_PERSISTENCE_OPS
    );
    // --- State signals ---
    readonly transactions: WritableSignal<Array<ITransaction>> = signal<Array<ITransaction>>([]);
    readonly accounts: WritableSignal<Array<IAccount>> = signal<Array<IAccount>>([]);
    readonly trashedAccounts: WritableSignal<Array<IAccount>> = signal<Array<IAccount>>([]);
    readonly payees: WritableSignal<Array<IPayee>> = signal<Array<IPayee>>([]);
    readonly categories: WritableSignal<Array<ICategory>> = signal<Array<ICategory>>([]);
    readonly schedules: WritableSignal<Array<IRecurringSchedule>> = signal<
        Array<IRecurringSchedule>
    >([]);
    readonly isLoading: WritableSignal<boolean> = signal<boolean>(false);
    readonly isInitialized: WritableSignal<boolean> = signal<boolean>(false);
    readonly dbRevision: WritableSignal<number> = signal<number>(0);
    readonly authError: WritableSignal<boolean> = signal<boolean>(false);
    readonly isDirty: WritableSignal<boolean> = signal<boolean>(false);
    readonly syncStatus: WritableSignal<SyncStatus> = signal<SyncStatus>('synced');
    readonly syncError: WritableSignal<string | null> = signal<string | null>(null);
    readonly hasLocalFallback: WritableSignal<boolean> = signal<boolean>(false);
    readonly lockStatus: WritableSignal<ILockStatus | null> = signal<ILockStatus | null>(null);
    /** Number of transactions merged from Drive in the last background sync. */
    readonly mergeCount: WritableSignal<number> = signal<number>(0);
    /** Transactions with true conflicts (both sides changed since last sync). */
    readonly syncConflicts: WritableSignal<Array<ITransactionConflict>> = signal<
        Array<ITransactionConflict>
    >([]);

    /**
     * Firebase UID — set by SyncService after auth resolves.
     * Used by commitToLocal() for scoping IndexedDB snapshots.
     */
    userId: string | null = null;

    /**
     * In-memory user-chosen v2 vault passphrase (never persisted to localStorage).
     */
    readonly vaultPassphrase: WritableSignal<string | null> = signal<string | null>(null);

    setVaultPassphrase(passphrase: string | null): void {
        this.vaultPassphrase.set(passphrase && passphrase.length > 0 ? passphrase : null);
    }

    // --- Database initialization ---

    async initialize(): Promise<void> {
        this.isLoading.set(true);
        try {
            await initDatabase();
            this.refreshAllFromDb();
            this.isInitialized.set(true);
        } catch (error: unknown) {
            console.error('Failed to initialize database:', error);
        } finally {
            this.isLoading.set(false);
        }
    }

    async loadFromEncryptedData(data: Uint8Array): Promise<void> {
        this.isLoading.set(true);
        try {
            await loadDatabase(data);
            this.refreshAllFromDb();
            this.isInitialized.set(true);
        } catch (error: unknown) {
            console.error('Failed to load encrypted data:', error);
        } finally {
            this.isLoading.set(false);
        }
    }

    // --- Transaction CRUD ---

    async addTransaction(tx: ITransaction): Promise<void> {
        insertTransaction(tx);
        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async addTransactions(txs: Array<ITransaction>): Promise<void> {
        insertTransactions(txs);
        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async updateTransaction(tx: ITransaction): Promise<void> {
        updateTransaction(tx);
        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async removeTransaction(txId: string): Promise<void> {
        deleteTransaction(txId);
        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    // --- Transfers ---

    async recordTransfer(
        fromAccountId: string,
        toAccountId: string,
        amount: number,
        date: ISODateString,
        memo: string
    ): Promise<void> {
        if (!Number.isFinite(amount) || amount <= 0) {
            throw new Error('Transfer amount must be greater than zero');
        }
        const fromAccount = this.accounts().find(a => a.id === fromAccountId);
        const toAccount = this.accounts().find(a => a.id === toAccountId);
        if (!fromAccount || !toAccount) throw new Error('Transfer accounts not found');

        const now = new Date().toISOString() as ISODateString;
        const makeId = (prefix: string): string =>
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? `${prefix}-${crypto.randomUUID()}`
                : `${prefix}-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
        const transferId = makeId('transfer');
        const fromTxId = makeId('tx');
        const toTxId = makeId('tx');

        // Ensure transfer payee exists
        const payeeName = 'Transfer';
        let transferPayee = this.payees().find(p => p.name === payeeName);
        if (!transferPayee) {
            transferPayee = await this.getOrCreatePayee(payeeName);
        }

        const fromTx: ITransaction = {
            id: fromTxId,
            accountId: fromAccountId,
            payeeId: transferPayee.id,
            date,
            payee: `Transfer to ${toAccount.name}`,
            memo,
            totalAmount: -amount,
            status: TransactionStatus.Cleared,
            splits: [
                {
                    id: `split-${fromTxId}`,
                    categoryId: null,
                    memo,
                    amount: -amount
                }
            ],
            checkNumber: null,
            importHash: `manual-transfer-${fromTxId}`,
            linkedTransferId: transferId,
            createdAt: now,
            updatedAt: now
        };

        const toTx: ITransaction = {
            id: toTxId,
            accountId: toAccountId,
            payeeId: transferPayee.id,
            date,
            payee: `Transfer from ${fromAccount.name}`,
            memo,
            totalAmount: amount,
            status: TransactionStatus.Cleared,
            splits: [
                {
                    id: `split-${toTxId}`,
                    categoryId: null,
                    memo,
                    amount: amount
                }
            ],
            checkNumber: null,
            importHash: `manual-transfer-${toTxId}`,
            linkedTransferId: transferId,
            createdAt: now,
            updatedAt: now
        };

        const transferRecord: ITransfer = {
            id: transferId,
            date,
            amount,
            fromAccountId,
            toAccountId,
            fromTransactionId: fromTxId,
            toTransactionId: toTxId,
            fromAccountNameSnapshot: fromAccount.name,
            toAccountNameSnapshot: toAccount.name,
            memo,
            createdAt: now,
            updatedAt: now,
            deletedAt: null
        };

        insertTransferAtomic(fromTx, toTx, transferRecord);

        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async applyReconciliationBatch(
        newPayees: Array<IPayee>,
        txsToImport: Array<ITransaction>,
        txsToUpdate: Array<ITransaction>
    ): Promise<void> {
        applyReconciliationBatch(newPayees, txsToImport, txsToUpdate);
        this.payees.set(getAllPayees());
        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    // --- Account CRUD ---

    async addAccount(account: IAccount): Promise<void> {
        insertAccount(account);
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async updateAccount(account: IAccount): Promise<void> {
        updateAccount(account);
        this.accounts.set(getAllAccounts());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async removeAccount(accountId: string): Promise<void> {
        softDeleteAccountCascade(accountId);
        this.accounts.set(getAllAccounts());
        this.trashedAccounts.set(getTrashedAccounts());
        this.transactions.set(getAllTransactions());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async restoreAccount(accountId: string): Promise<void> {
        restoreAccountCascade(accountId);
        this.accounts.set(getAllAccounts());
        this.trashedAccounts.set(getTrashedAccounts());
        this.transactions.set(getAllTransactions());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async purgeAccount(accountId: string): Promise<void> {
        purgeAccountCascade(accountId);
        this.accounts.set(getAllAccounts());
        this.trashedAccounts.set(getTrashedAccounts());
        this.transactions.set(getAllTransactions());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async emptyTrash(): Promise<void> {
        purgeAllTrashedAccounts();
        this.accounts.set(getAllAccounts());
        this.trashedAccounts.set(getTrashedAccounts());
        this.transactions.set(getAllTransactions());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    // --- Payee ---

    async getOrCreatePayee(name: string): Promise<IPayee> {
        // Check signal cache first
        const existing: IPayee | undefined = this.payees().find(
            (p: IPayee): boolean => p.name === name
        );
        if (existing) return existing;

        // Check DB
        const dbPayee: IPayee | null = getPayeeByName(name);
        if (dbPayee) {
            this.payees.set(getAllPayees());
            return dbPayee;
        }

        // Create new
        const now: ISODateString = new Date().toISOString() as ISODateString;
        const newPayee: IPayee = {
            id: `payee-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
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
            createdAt: now,
            updatedAt: now
        };

        insertPayee(newPayee);
        this.payees.set(getAllPayees());
        await this.commitToLocal();
        this.isDirty.set(true);
        return newPayee;
    }

    // --- Category ---

    async createCategory(name: string, parentId: string | null = null): Promise<ICategory> {
        const now = new Date().toISOString() as ISODateString;
        const newCat: ICategory = {
            id: `category-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
            parentId,
            name,
            description: null,
            isActive: true,
            createdAt: now,
            updatedAt: now
        };

        insertCategory(newCat);
        this.categories.set(getAllCategories());
        await this.commitToLocal();
        this.isDirty.set(true);
        return newCat;
    }

    async updateCategory(category: ICategory): Promise<void> {
        updateCategory(category);
        this.categories.set(getAllCategories());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async deleteCategory(categoryId: string): Promise<void> {
        deleteCategory(categoryId);
        this.categories.set(getAllCategories());
        this.transactions.set(getAllTransactions());
        this.payees.set(getAllPayees());
        this.schedules.set(getAllRecurringSchedules());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    // --- Category Aliases ---

    getCategoryAlias(alias: string): string | null {
        return getCategoryAlias(alias);
    }

    async upsertCategoryAlias(alias: string, categoryId: string): Promise<void> {
        upsertCategoryAlias(alias, categoryId);
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async updatePayee(payee: IPayee): Promise<void> {
        updatePayee(payee);
        this.payees.set(getAllPayees());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async mergePayees(
        sourcePayeeId: string,
        targetPayeeId: string
    ): Promise<{ affectedTransactions: number; affectedSchedules: number }> {
        const result = mergePayeesInDb(sourcePayeeId, targetPayeeId);
        this.payees.set(getAllPayees());
        this.transactions.set(getAllTransactions());
        this.schedules.set(getAllRecurringSchedules());
        await this.commitToLocal();
        this.isDirty.set(true);
        return result;
    }

    async bulkUpsertPayeesAndAliases(
        payeeCategoryMappings: Map<string, string>,
        aliasMappings: Map<string, string>
    ): Promise<void> {
        const now = new Date().toISOString() as ISODateString;
        const currentPayees = [...this.payees()];
        const payeeMap = new Map<string, IPayee>(currentPayees.map(p => [p.name.toLowerCase(), p]));

        for (const [payeeName, categoryId] of payeeCategoryMappings) {
            const existing = payeeMap.get(payeeName.toLowerCase());
            if (existing) {
                if (existing.defaultCategoryId !== categoryId) {
                    existing.defaultCategoryId = categoryId;
                    existing.updatedAt = now;
                    updatePayee(existing);
                }
            } else {
                const newPayee: IPayee = {
                    id: `payee-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                    name: payeeName,
                    address: null,
                    city: null,
                    state: null,
                    zipCode: null,
                    latitude: null,
                    longitude: null,
                    website: null,
                    phone: null,
                    notes: null,
                    defaultCategoryId: categoryId,
                    createdAt: now,
                    updatedAt: now
                };
                insertPayee(newPayee);
                payeeMap.set(payeeName.toLowerCase(), newPayee);
            }
        }

        for (const [alias, categoryId] of aliasMappings) {
            upsertCategoryAlias(alias, categoryId);
        }

        this.payees.set(getAllPayees());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    // --- Recurring Schedules ---

    async addSchedule(schedule: IRecurringSchedule): Promise<void> {
        insertRecurringSchedule(schedule);
        this.schedules.set(getAllRecurringSchedules());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async updateSchedule(schedule: IRecurringSchedule): Promise<void> {
        updateRecurringSchedule(schedule);
        this.schedules.set(getAllRecurringSchedules());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    async removeSchedule(scheduleId: string): Promise<void> {
        deleteRecurringSchedule(scheduleId);
        this.schedules.set(getAllRecurringSchedules());
        await this.commitToLocal();
        this.isDirty.set(true);
    }

    // --- Sync helpers ---

    exportForSync(): Uint8Array {
        return exportDatabase();
    }

    async reconcileTransactions(
        parsedTxs: Array<IParsedTransaction>,
        accountId: string
    ): Promise<Array<IReconciliationMatch>> {
        const db = getDb();
        if (!db) throw new Error('Database not initialized');
        return ReconciliationEngine.reconcile(db, parsedTxs, accountId);
    }

    /**
     * Resolve a specific conflict by choosing one side.
     * Called by the ConflictResolutionModal after the user makes a choice.
     *
     * @param id         Transaction ID
     * @param keepMine   true = keep local version, false = apply remote version
     */
    async resolveConflict(id: string, keepMine: boolean): Promise<void> {
        if (!keepMine) {
            // Apply the remote version — it's already in syncConflicts
            const conflict = this.syncConflicts().find(c => c.id === id);
            if (conflict) {
                const now = new Date().toISOString();
                const existingLocal = this.transactions().find(t => t.id === id);
                const theirsSplits =
                    'splits' in conflict.theirs && Array.isArray(conflict.theirs.splits)
                        ? conflict.theirs.splits
                        : (existingLocal?.splits ?? []);
                const linkedTransferId =
                    'linkedTransferId' in conflict.theirs &&
                    typeof conflict.theirs.linkedTransferId === 'string'
                        ? conflict.theirs.linkedTransferId
                        : existingLocal?.linkedTransferId;
                const tx: ITransaction = {
                    id: conflict.id,
                    accountId: conflict.theirs.accountId,
                    payeeId: conflict.theirs.payeeId,
                    date: conflict.theirs.date as ISODateString,
                    payee: conflict.theirs.payee,
                    memo: conflict.theirs.memo ?? '',
                    totalAmount: conflict.theirs.totalAmount,
                    status: conflict.theirs.status as ITransaction['status'],
                    splits: theirsSplits,
                    checkNumber: conflict.theirs.checkNumber,
                    importHash: conflict.theirs.importHash ?? '',
                    ...(linkedTransferId ? { linkedTransferId } : {}),
                    createdAt: (existingLocal?.createdAt ?? now) as ISODateString,
                    updatedAt: now as ISODateString
                };
                await this.updateTransaction(tx);
            }
        }
        // Remove this conflict from the list (whether kept mine or applied theirs)
        this.syncConflicts.update(c => c.filter(x => x.id !== id));
    }

    reset(): void {
        resetDatabase();
        this.transactions.set([]);
        this.accounts.set([]);
        this.trashedAccounts.set([]);
        this.payees.set([]);
        this.categories.set([]);
        this.schedules.set([]);
        this.isInitialized.set(false);
        this.isDirty.set(false);
        this.syncStatus.set('synced');
        this.syncError.set(null);
        this.authError.set(false);
        this.hasLocalFallback.set(false);
        this.lockStatus.set(null);
        this.mergeCount.set(0);
        this.syncConflicts.set([]);
        this.userId = null;
        this.vaultPassphrase.set(null);
    }

    // --- Private helpers ---

    /**
     * Immediately commits the current SQL.js state to IndexedDB.
     * Called after every mutation as the local write-through step.
     * Requires both userId and an unlocked v2 vaultPassphrase.
     */
    async commitToLocal(): Promise<void> {
        const passphrase = this.vaultPassphrase();
        if (!this.userId || !passphrase) return;
        try {
            const dbExport = exportDatabase();
            const encrypted = await encryptDatabase(dbExport, passphrase);
            await this.localPersistenceOps.saveLocalSnapshot(encrypted, Date.now(), this.userId);
        } catch (err: unknown) {
            console.error('[LedgerStore] commitToLocal failed (non-fatal):', err);
        }
    }

    private refreshAllFromDb(): void {
        this.transactions.set(getAllTransactions());
        this.accounts.set(getAllAccounts());
        this.trashedAccounts.set(getTrashedAccounts());
        this.payees.set(getAllPayees());
        this.categories.set(getAllCategories());
        this.schedules.set(getAllRecurringSchedules());
        this.dbRevision.update((r: number): number => r + 1);
    }
}
