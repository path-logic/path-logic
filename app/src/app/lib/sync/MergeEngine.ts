import type { ISplit } from '@core';
import type { Database, SqlValue } from 'sql.js';

import { SQL_QUERIES } from '../storage/SQLiteAdapter';

// ── Public types ──────────────────────────────────────────────────────────────

/**
 * Both sides of a conflicting transaction.
 * "mine" = local version, "theirs" = remote (Drive) version.
 *
 * A true conflict occurs when BOTH local and remote updatedAt timestamps
 * are newer than the last Drive sync time AND their contents differ.
 * LWW cannot auto-resolve these without potentially discarding user intent,
 * so they are surfaced in the conflict resolution modal.
 */
export interface ITransactionConflict {
    id: string;
    mine: IConflictSide;
    theirs: IConflictSide;
}

export interface IConflictSide {
    date: string;
    payee: string;
    totalAmount: number; // in cents
    memo: string | null;
    status: string;
    checkNumber: string | null;
    accountId: string;
    payeeId: string;
    importHash: string | null;
    linkedTransferId?: string | null;
    splits?: Array<ISplit>;
    updatedAt: string;
}

/**
 * Result returned by mergeRemoteIntoLocal().
 */
export interface IMergeResult {
    /** Records where remote was newer and was silently applied (LWW). */
    mergedCount: number;
    /** Transactions where BOTH sides changed since last Drive sync with differing content. */
    conflicts: Array<ITransactionConflict>;
}

// ── Explicit column schemas (eliminates fragile SELECT * positional indexing) ──

const CATEGORY_COLUMNS = [
    'id',
    'parentId',
    'name',
    'description',
    'isActive',
    'isDeleted',
    'clientId',
    'createdAt',
    'updatedAt'
] as const;

const CATEGORY_ALIAS_COLUMNS = ['alias', 'categoryId'] as const;

const PAYEE_COLUMNS = [
    'id',
    'name',
    'address',
    'city',
    'state',
    'zipCode',
    'latitude',
    'longitude',
    'website',
    'phone',
    'notes',
    'defaultCategoryId',
    'isDeleted',
    'clientId',
    'createdAt',
    'updatedAt'
] as const;

const ACCOUNT_COLUMNS = [
    'id',
    'name',
    'type',
    'institutionName',
    'isActive',
    'deletedAt',
    'isDeleted',
    'clientId',
    'createdAt',
    'updatedAt',
    'accountNumber',
    'abbreviation',
    'openingBalance',
    'openingDate',
    'notes',
    'isFavorite',
    'isTaxRelated',
    'linkedAccountId',
    'creditCardDetails'
] as const;

const LOAN_DETAILS_COLUMNS = [
    'account_id',
    'original_amount',
    'interest_rate',
    'term_months',
    'monthly_payment',
    'payment_due_day',
    'start_date',
    'metadata',
    'isDeleted',
    'clientId',
    'created_at',
    'updated_at',
    'principal_and_interest_payment',
    'balloon_amount',
    'payment_frequency',
    'compounding_frequency',
    'is_adjustable_rate',
    'next_rate_adjustment_date',
    'next_adjustment_rate',
    'linked_asset_account_id',
    'interest_category_id'
] as const;

const TRANSACTION_COLUMNS = [
    'id',
    'accountId',
    'payeeId',
    'date',
    'payee',
    'memo',
    'totalAmount',
    'status',
    'checkNumber',
    'importHash',
    'linkedTransferId',
    'isDeleted',
    'deletedAt',
    'clientId',
    'createdAt',
    'updatedAt'
] as const;

const SPLIT_COLUMNS = [
    'id',
    'transactionId',
    'categoryId',
    'memo',
    'amount',
    'isDeleted',
    'deletedAt',
    'clientId',
    'updatedAt'
] as const;

const TRANSFER_COLUMNS = [
    'id',
    'date',
    'amount',
    'fromAccountId',
    'toAccountId',
    'fromTransactionId',
    'toTransactionId',
    'fromAccountNameSnapshot',
    'toAccountNameSnapshot',
    'memo',
    'isDeleted',
    'deletedAt',
    'clientId',
    'createdAt',
    'updatedAt'
] as const;

const RECURRING_SCHEDULE_COLUMNS = [
    'id',
    'accountId',
    'payee',
    'amount',
    'type',
    'frequency',
    'paymentMethod',
    'startDate',
    'endDate',
    'nextDueDate',
    'lastOccurredDate',
    'memo',
    'autoPost',
    'isActive',
    'isDeleted',
    'clientId',
    'createdAt',
    'updatedAt'
] as const;

const RECURRING_SPLIT_COLUMNS = [
    'id',
    'scheduleId',
    'categoryId',
    'memo',
    'amount',
    'isDeleted',
    'clientId',
    'updatedAt'
] as const;

const USER_SETTINGS_COLUMNS = ['key', 'value', 'updatedAt'] as const;

type SqlRowRecord = Record<string, SqlValue>;

interface IFlatTableConfig {
    tableName: string;
    columns: ReadonlyArray<string>;
    pkColumn: string;
    updatedAtColumn: string;
    orderBy?: string;
}

interface ITransactionRow {
    id: string;
    accountId: string;
    payeeId: string;
    date: string;
    payee: string;
    memo: string;
    totalAmount: number;
    status: string;
    checkNumber: string | null;
    importHash: string;
    linkedTransferId: string | null;
    isDeleted: number;
    deletedAt: string | null;
    clientId: string | null;
    createdAt: string | null;
    updatedAt: string;
}

interface ISplitRow {
    id: string;
    transactionId: string;
    categoryId: string | null;
    memo: string | null;
    amount: number;
    isDeleted: number;
    deletedAt: string | null;
    clientId: string | null;
    updatedAt: string;
}

interface IScheduleRow {
    id: string;
    accountId: string;
    payee: string;
    amount: number;
    type: string;
    frequency: string;
    paymentMethod: string;
    startDate: string;
    endDate: string | null;
    nextDueDate: string;
    lastOccurredDate: string | null;
    memo: string;
    autoPost: number;
    isActive: number;
    isDeleted: number;
    clientId: string | null;
    createdAt: string | null;
    updatedAt: string;
}

interface IRecurringSplitRow {
    id: string;
    scheduleId: string;
    categoryId: string | null;
    memo: string | null;
    amount: number;
    isDeleted: number;
    clientId: string | null;
    updatedAt: string;
}

// ── Engine ────────────────────────────────────────────────────────────────────

/**
 * SQLiteMergeEngine handles the logical merging of two Path Logic databases.
 *
 * Strategy:
 *   - New remote records → inserted locally (no conflict)
 *   - Identical content on both sides → no-op (prevents first-sync conflict storms)
 *   - Non-transaction tables:
 *       * Remote changed since lastSyncTime, local unchanged → apply remote
 *       * Both changed since lastSyncTime (including lastSyncTime === 0) → true LWW (remoteMs >= localMs wins)
 *   - Transactions:
 *       * Remote changed since lastSyncTime, local unchanged → apply remote
 *       * Both changed since lastSyncTime AND contents differ (including lastSyncTime === 0) → conflict
 *       * Local newer, remote unchanged → keep local
 */
// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export class SQLiteMergeEngine {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    private constructor() {}

    /**
     * Merges a remote database into the local one.
     *
     * @param remoteDb       The remote Drive database instance
     * @param localDb        The local (primary) database instance
     * @param lastSyncTime   Unix ms timestamp of the last successful Drive sync.
     *                       Pass 0 on first sync.
     * @returns IMergeResult with the count of auto-merged records and any conflicts.
     */
    public static async mergeRemoteIntoLocal(
        remoteDb: Database,
        localDb: Database,
        lastSyncTime: number = 0
    ): Promise<IMergeResult> {
        let mergedCount = 0;
        const conflicts: Array<ITransactionConflict> = [];

        // Merge in foreign-key dependency order:
        // 1. Categories (parent categories first)
        mergedCount += this.mergeFlatTable(
            remoteDb,
            localDb,
            {
                tableName: 'categories',
                columns: CATEGORY_COLUMNS,
                pkColumn: 'id',
                updatedAtColumn: 'updatedAt',
                orderBy: 'CASE WHEN parentId IS NULL THEN 0 ELSE 1 END, id ASC'
            },
            lastSyncTime
        );

        // 2. Category Aliases
        mergedCount += this.mergeCategoryAliases(remoteDb, localDb);

        // 3. Payees
        mergedCount += this.mergeFlatTable(
            remoteDb,
            localDb,
            {
                tableName: 'payees',
                columns: PAYEE_COLUMNS,
                pkColumn: 'id',
                updatedAtColumn: 'updatedAt'
            },
            lastSyncTime
        );

        // 4. Accounts (including all 9 extended metadata columns)
        mergedCount += this.mergeFlatTable(
            remoteDb,
            localDb,
            {
                tableName: 'accounts',
                columns: ACCOUNT_COLUMNS,
                pkColumn: 'id',
                updatedAtColumn: 'updatedAt'
            },
            lastSyncTime
        );

        // 5. Loan Details (keyed by account_id, timestamp updated_at)
        mergedCount += this.mergeFlatTable(
            remoteDb,
            localDb,
            {
                tableName: 'loan_details',
                columns: LOAN_DETAILS_COLUMNS,
                pkColumn: 'account_id',
                updatedAtColumn: 'updated_at'
            },
            lastSyncTime
        );

        // 6. Transactions & Splits (with conflict detection)
        const txResult = this.mergeTransactions(remoteDb, localDb, lastSyncTime);
        mergedCount += txResult.mergedCount;
        conflicts.push(...txResult.conflicts);

        // 7. Transfers
        mergedCount += this.mergeFlatTable(
            remoteDb,
            localDb,
            {
                tableName: 'transfers',
                columns: TRANSFER_COLUMNS,
                pkColumn: 'id',
                updatedAtColumn: 'updatedAt'
            },
            lastSyncTime
        );

        // 8. Recurring Schedules & Recurring Splits
        mergedCount += this.mergeRecurringSchedules(remoteDb, localDb, lastSyncTime);

        // 9. User Settings (keyed by key, timestamp updatedAt)
        mergedCount += this.mergeFlatTable(
            remoteDb,
            localDb,
            {
                tableName: 'user_settings',
                columns: USER_SETTINGS_COLUMNS,
                pkColumn: 'key',
                updatedAtColumn: 'updatedAt'
            },
            lastSyncTime
        );

        return { mergedCount, conflicts };
    }

    // ── Generic flat-table merger (true LWW) ──────────────────────────────────

    private static mergeFlatTable(
        remoteDb: Database,
        localDb: Database,
        config: IFlatTableConfig,
        lastSyncTime: number
    ): number {
        const { tableName, columns, pkColumn, updatedAtColumn, orderBy } = config;
        if (!this.tableExists(remoteDb, tableName) || !this.tableExists(localDb, tableName)) {
            return 0;
        }

        let mergedCount = 0;
        const colList = columns.join(', ');
        const orderClause = orderBy ? ` ORDER BY ${orderBy}` : '';
        const remoteRows = this.queryNamedRows(
            remoteDb,
            `SELECT ${colList} FROM ${tableName}${orderClause}`
        );

        for (const remoteItem of remoteRows) {
            const pkValue = remoteItem[pkColumn];
            if (pkValue === null || pkValue === undefined) continue;

            const localRows = this.queryNamedRows(
                localDb,
                `SELECT ${colList} FROM ${tableName} WHERE ${pkColumn} = ?`,
                [pkValue]
            );

            const localItem = localRows[0];
            if (!localItem) {
                this.insertNamedRow(localDb, tableName, columns, remoteItem);
                mergedCount++;
                continue;
            }

            if (this.areFlatRowsEquivalent(localItem, remoteItem, columns, updatedAtColumn)) {
                continue;
            }

            const remoteMs = this.toTimestampMs(remoteItem[updatedAtColumn]);
            const localMs = this.toTimestampMs(localItem[updatedAtColumn]);

            const remoteChanged = remoteMs > lastSyncTime;
            const localChanged = localMs > lastSyncTime;

            if (
                (remoteChanged && !localChanged) ||
                (remoteChanged && localChanged && remoteMs >= localMs)
            ) {
                this.updateNamedRow(localDb, tableName, columns, pkColumn, remoteItem);
                mergedCount++;
            }
        }

        return mergedCount;
    }

    // ── Category aliases merger ───────────────────────────────────────────────

    private static mergeCategoryAliases(remoteDb: Database, localDb: Database): number {
        if (
            !this.tableExists(remoteDb, 'category_aliases') ||
            !this.tableExists(localDb, 'category_aliases')
        ) {
            return 0;
        }

        let mergedCount = 0;
        const colList = CATEGORY_ALIAS_COLUMNS.join(', ');
        const remoteRows = this.queryNamedRows(remoteDb, `SELECT ${colList} FROM category_aliases`);

        for (const remoteAlias of remoteRows) {
            const alias = remoteAlias['alias'];
            const categoryId = remoteAlias['categoryId'];
            if (typeof alias !== 'string' || typeof categoryId !== 'string') continue;

            // Ensure referenced category exists locally before inserting alias
            const catExists = this.queryNamedRows(
                localDb,
                'SELECT id FROM categories WHERE id = ?',
                [categoryId]
            );
            if (catExists.length === 0) continue;

            const localRows = this.queryNamedRows(
                localDb,
                'SELECT alias, categoryId FROM category_aliases WHERE alias = ?',
                [alias]
            );

            if (localRows.length === 0) {
                localDb.run('INSERT INTO category_aliases (alias, categoryId) VALUES (?, ?)', [
                    alias,
                    categoryId
                ]);
                mergedCount++;
            }
        }

        return mergedCount;
    }

    // ── Transaction merger (with conflict detection) ──────────────────────────

    private static mergeTransactions(
        remoteDb: Database,
        localDb: Database,
        lastSyncTime: number
    ): { mergedCount: number; conflicts: Array<ITransactionConflict> } {
        let mergedCount = 0;
        const conflicts: Array<ITransactionConflict> = [];

        if (
            !this.tableExists(remoteDb, 'transactions') ||
            !this.tableExists(localDb, 'transactions')
        ) {
            return { mergedCount, conflicts };
        }

        const txColList = TRANSACTION_COLUMNS.join(', ');
        const remoteRows = this.queryNamedRows(remoteDb, `SELECT ${txColList} FROM transactions`);

        for (const remoteRecord of remoteRows) {
            const remoteTx = this.toTransactionRow(remoteRecord);
            const remoteSplits = this.fetchSplitsForTransaction(remoteDb, remoteTx.id);

            const localRows = this.queryNamedRows(
                localDb,
                `SELECT ${txColList} FROM transactions WHERE id = ?`,
                [remoteTx.id]
            );

            const localRecord = localRows[0];
            if (!localRecord) {
                // New transaction from remote — insert directly
                this.applyTransaction(localDb, remoteTx, remoteSplits);
                mergedCount++;
                continue;
            }

            const localTx = this.toTransactionRow(localRecord);
            const localSplits = this.fetchSplitsForTransaction(localDb, localTx.id);

            // If contents are identical (including splits), skip — prevents first-sync conflict storms
            if (this.areTransactionsEquivalent(localTx, localSplits, remoteTx, remoteSplits)) {
                continue;
            }

            const remoteMs = this.toTimestampMs(remoteTx.updatedAt);
            const localMs = this.toTimestampMs(localTx.updatedAt);

            const remoteChangedSinceSync = remoteMs > lastSyncTime;
            const localChangedSinceSync = localMs > lastSyncTime;

            if (remoteChangedSinceSync && localChangedSinceSync) {
                // True conflict: BOTH sides changed since last Drive sync AND contents differ
                conflicts.push({
                    id: remoteTx.id,
                    mine: this.toConflictSide(localTx, localSplits),
                    theirs: this.toConflictSide(remoteTx, remoteSplits)
                });
            } else if (remoteChangedSinceSync && !localChangedSinceSync) {
                // Remote changed, local unchanged → apply remote (LWW)
                this.applyTransaction(localDb, remoteTx, remoteSplits);
                mergedCount++;
            }
            // else: local changed or both equal → keep local
        }

        return { mergedCount, conflicts };
    }

    // ── Recurring schedule merger (true LWW) ──────────────────────────────────

    private static mergeRecurringSchedules(
        remoteDb: Database,
        localDb: Database,
        lastSyncTime: number
    ): number {
        if (
            !this.tableExists(remoteDb, 'recurring_schedules') ||
            !this.tableExists(localDb, 'recurring_schedules')
        ) {
            return 0;
        }

        let mergedCount = 0;
        const schedColList = RECURRING_SCHEDULE_COLUMNS.join(', ');
        const remoteRows = this.queryNamedRows(
            remoteDb,
            `SELECT ${schedColList} FROM recurring_schedules`
        );

        for (const remoteRecord of remoteRows) {
            const remoteSchedule = this.toScheduleRow(remoteRecord);
            const remoteSplits = this.fetchRecurringSplitsForSchedule(remoteDb, remoteSchedule.id);

            const localRows = this.queryNamedRows(
                localDb,
                `SELECT ${schedColList} FROM recurring_schedules WHERE id = ?`,
                [remoteSchedule.id]
            );

            const localRecord = localRows[0];
            if (!localRecord) {
                this.applySchedule(localDb, remoteSchedule, remoteSplits);
                mergedCount++;
                continue;
            }

            const localSchedule = this.toScheduleRow(localRecord);
            const localSplits = this.fetchRecurringSplitsForSchedule(localDb, localSchedule.id);

            if (
                this.areSchedulesEquivalent(
                    localSchedule,
                    localSplits,
                    remoteSchedule,
                    remoteSplits
                )
            ) {
                continue;
            }

            const localMs = this.toTimestampMs(localSchedule.updatedAt);
            const remoteMs = this.toTimestampMs(remoteSchedule.updatedAt);

            const remoteChanged = remoteMs > lastSyncTime;
            const localChanged = localMs > lastSyncTime;

            if (
                (remoteChanged && !localChanged) ||
                (remoteChanged && localChanged && remoteMs >= localMs)
            ) {
                this.applySchedule(localDb, remoteSchedule, remoteSplits);
                mergedCount++;
            }
        }

        return mergedCount;
    }

    // ── Apply helpers ─────────────────────────────────────────────────────────

    private static applyTransaction(
        localDb: Database,
        remoteTx: ITransactionRow,
        remoteSplits: Array<ISplitRow>
    ): void {
        localDb.run(
            SQL_QUERIES.INSERT_TRANSACTION.replace('INSERT INTO', 'INSERT OR REPLACE INTO'),
            [
                remoteTx.id,
                remoteTx.accountId,
                remoteTx.payeeId,
                remoteTx.date,
                remoteTx.payee,
                remoteTx.memo,
                remoteTx.totalAmount,
                remoteTx.status,
                remoteTx.checkNumber,
                remoteTx.importHash,
                remoteTx.linkedTransferId,
                remoteTx.isDeleted,
                remoteTx.clientId,
                remoteTx.createdAt,
                remoteTx.updatedAt
            ]
        );

        if (remoteTx.deletedAt !== null) {
            localDb.run('UPDATE transactions SET deletedAt = ? WHERE id = ?', [
                remoteTx.deletedAt,
                remoteTx.id
            ]);
        }

        localDb.run('DELETE FROM splits WHERE transactionId = ?', [remoteTx.id]);
        for (const split of remoteSplits) {
            localDb.run(SQL_QUERIES.INSERT_SPLIT, [
                split.id,
                remoteTx.id,
                split.categoryId,
                split.memo,
                split.amount,
                split.isDeleted,
                split.clientId,
                split.updatedAt
            ]);
            if (split.isDeleted !== 0 || split.deletedAt !== null) {
                localDb.run('UPDATE splits SET isDeleted = ?, deletedAt = ? WHERE id = ?', [
                    split.isDeleted,
                    split.deletedAt,
                    split.id
                ]);
            }
        }
    }

    private static applySchedule(
        localDb: Database,
        remoteSchedule: IScheduleRow,
        remoteSplits: Array<IRecurringSplitRow>
    ): void {
        localDb.run(
            SQL_QUERIES.INSERT_RECURRING_SCHEDULE.replace('INSERT INTO', 'INSERT OR REPLACE INTO'),
            [
                remoteSchedule.id,
                remoteSchedule.accountId,
                remoteSchedule.payee,
                remoteSchedule.amount,
                remoteSchedule.type,
                remoteSchedule.frequency,
                remoteSchedule.paymentMethod,
                remoteSchedule.startDate,
                remoteSchedule.endDate,
                remoteSchedule.nextDueDate,
                remoteSchedule.lastOccurredDate,
                remoteSchedule.memo,
                remoteSchedule.autoPost,
                remoteSchedule.isActive,
                remoteSchedule.isDeleted,
                remoteSchedule.clientId,
                remoteSchedule.createdAt,
                remoteSchedule.updatedAt
            ]
        );

        localDb.run('DELETE FROM recurring_splits WHERE scheduleId = ?', [remoteSchedule.id]);
        for (const split of remoteSplits) {
            localDb.run(SQL_QUERIES.INSERT_RECURRING_SPLIT, [
                split.id,
                remoteSchedule.id,
                split.categoryId,
                split.memo,
                split.amount,
                split.isDeleted,
                split.clientId,
                split.updatedAt
            ]);
            if (split.isDeleted !== 0) {
                localDb.run('UPDATE recurring_splits SET isDeleted = ? WHERE id = ?', [
                    split.isDeleted,
                    split.id
                ]);
            }
        }
    }

    // ── Conflict & equivalence helpers ────────────────────────────────────────

    private static toConflictSide(tx: ITransactionRow, splits: Array<ISplitRow>): IConflictSide {
        const activeSplits: Array<ISplit> = splits
            .filter(s => s.isDeleted === 0)
            .map(s => ({
                id: s.id,
                categoryId: s.categoryId,
                memo: s.memo ?? '',
                amount: s.amount
            }));

        return {
            date: tx.date,
            payee: tx.payee,
            totalAmount: tx.totalAmount,
            memo: tx.memo,
            status: tx.status,
            checkNumber: tx.checkNumber,
            accountId: tx.accountId,
            payeeId: tx.payeeId,
            importHash: tx.importHash,
            linkedTransferId: tx.linkedTransferId,
            splits: activeSplits,
            updatedAt: tx.updatedAt
        };
    }

    private static areFlatRowsEquivalent(
        localRow: SqlRowRecord,
        remoteRow: SqlRowRecord,
        columns: ReadonlyArray<string>,
        updatedAtColumn: string
    ): boolean {
        for (const col of columns) {
            // Ignore sync-bookkeeping metadata when checking whether domain content actually differs
            if (
                col === 'clientId' ||
                col === updatedAtColumn ||
                col === 'createdAt' ||
                col === 'created_at'
            ) {
                continue;
            }
            if ((localRow[col] ?? null) !== (remoteRow[col] ?? null)) {
                return false;
            }
        }
        return true;
    }

    private static areTransactionsEquivalent(
        localTx: ITransactionRow,
        localSplits: Array<ISplitRow>,
        remoteTx: ITransactionRow,
        remoteSplits: Array<ISplitRow>
    ): boolean {
        if (
            localTx.accountId !== remoteTx.accountId ||
            localTx.payeeId !== remoteTx.payeeId ||
            localTx.date !== remoteTx.date ||
            localTx.payee !== remoteTx.payee ||
            (localTx.memo ?? '') !== (remoteTx.memo ?? '') ||
            localTx.totalAmount !== remoteTx.totalAmount ||
            localTx.status !== remoteTx.status ||
            (localTx.checkNumber ?? null) !== (remoteTx.checkNumber ?? null) ||
            (localTx.importHash ?? '') !== (remoteTx.importHash ?? '') ||
            (localTx.linkedTransferId ?? null) !== (remoteTx.linkedTransferId ?? null) ||
            localTx.isDeleted !== remoteTx.isDeleted
        ) {
            return false;
        }

        const normLocal = localSplits
            .filter(s => s.isDeleted === 0)
            .sort((a, b) => a.id.localeCompare(b.id));
        const normRemote = remoteSplits
            .filter(s => s.isDeleted === 0)
            .sort((a, b) => a.id.localeCompare(b.id));

        if (normLocal.length !== normRemote.length) return false;
        for (let i = 0; i < normLocal.length; i++) {
            const ls = normLocal[i];
            const rs = normRemote[i];
            if (!ls || !rs) return false;
            if (
                ls.id !== rs.id ||
                (ls.categoryId ?? null) !== (rs.categoryId ?? null) ||
                (ls.memo ?? '') !== (rs.memo ?? '') ||
                ls.amount !== rs.amount
            ) {
                return false;
            }
        }

        return true;
    }

    private static areSchedulesEquivalent(
        localSchedule: IScheduleRow,
        localSplits: Array<IRecurringSplitRow>,
        remoteSchedule: IScheduleRow,
        remoteSplits: Array<IRecurringSplitRow>
    ): boolean {
        if (
            localSchedule.accountId !== remoteSchedule.accountId ||
            localSchedule.payee !== remoteSchedule.payee ||
            localSchedule.amount !== remoteSchedule.amount ||
            localSchedule.type !== remoteSchedule.type ||
            localSchedule.frequency !== remoteSchedule.frequency ||
            localSchedule.paymentMethod !== remoteSchedule.paymentMethod ||
            localSchedule.startDate !== remoteSchedule.startDate ||
            (localSchedule.endDate ?? null) !== (remoteSchedule.endDate ?? null) ||
            localSchedule.nextDueDate !== remoteSchedule.nextDueDate ||
            (localSchedule.lastOccurredDate ?? null) !==
                (remoteSchedule.lastOccurredDate ?? null) ||
            (localSchedule.memo ?? '') !== (remoteSchedule.memo ?? '') ||
            localSchedule.autoPost !== remoteSchedule.autoPost ||
            localSchedule.isActive !== remoteSchedule.isActive ||
            localSchedule.isDeleted !== remoteSchedule.isDeleted
        ) {
            return false;
        }

        const normLocal = localSplits
            .filter(s => s.isDeleted === 0)
            .sort((a, b) => a.id.localeCompare(b.id));
        const normRemote = remoteSplits
            .filter(s => s.isDeleted === 0)
            .sort((a, b) => a.id.localeCompare(b.id));

        if (normLocal.length !== normRemote.length) return false;
        for (let i = 0; i < normLocal.length; i++) {
            const ls = normLocal[i];
            const rs = normRemote[i];
            if (!ls || !rs) return false;
            if (
                ls.id !== rs.id ||
                (ls.categoryId ?? null) !== (rs.categoryId ?? null) ||
                (ls.memo ?? '') !== (rs.memo ?? '') ||
                ls.amount !== rs.amount
            ) {
                return false;
            }
        }

        return true;
    }

    // ── Named-column query & mapping helpers ──────────────────────────────────

    private static tableExists(db: Database, tableName: string): boolean {
        const res = db.exec(`SELECT name FROM sqlite_master WHERE type='table' AND name = ?`, [
            tableName
        ]);
        return res.length > 0 && (res[0]?.values.length ?? 0) > 0;
    }

    private static queryNamedRows(
        db: Database,
        sql: string,
        params?: Array<SqlValue>
    ): Array<SqlRowRecord> {
        const result = params ? db.exec(sql, params) : db.exec(sql);
        const first = result[0];
        if (!first || first.values.length === 0) return [];

        const cols = first.columns;
        const records: Array<SqlRowRecord> = [];
        for (const row of first.values) {
            if (!row) continue;
            const record: SqlRowRecord = {};
            for (let i = 0; i < cols.length; i++) {
                const colName = cols[i];
                if (colName !== undefined) {
                    record[colName] = row[i] ?? null;
                }
            }
            records.push(record);
        }
        return records;
    }

    private static fetchSplitsForTransaction(
        db: Database,
        transactionId: string
    ): Array<ISplitRow> {
        if (!this.tableExists(db, 'splits')) return [];
        const rows = this.queryNamedRows(
            db,
            `SELECT ${SPLIT_COLUMNS.join(', ')} FROM splits WHERE transactionId = ? ORDER BY id ASC`,
            [transactionId]
        );
        return rows.map(r => ({
            id: String(r['id'] ?? ''),
            transactionId: String(r['transactionId'] ?? transactionId),
            categoryId: r['categoryId'] !== null ? String(r['categoryId']) : null,
            memo: r['memo'] !== null ? String(r['memo']) : null,
            amount: Number(r['amount'] ?? 0),
            isDeleted: Number(r['isDeleted'] ?? 0),
            deletedAt: r['deletedAt'] !== null ? String(r['deletedAt']) : null,
            clientId: r['clientId'] !== null ? String(r['clientId']) : null,
            updatedAt: String(r['updatedAt'] ?? '')
        }));
    }

    private static fetchRecurringSplitsForSchedule(
        db: Database,
        scheduleId: string
    ): Array<IRecurringSplitRow> {
        if (!this.tableExists(db, 'recurring_splits')) return [];
        const rows = this.queryNamedRows(
            db,
            `SELECT ${RECURRING_SPLIT_COLUMNS.join(', ')} FROM recurring_splits WHERE scheduleId = ? ORDER BY id ASC`,
            [scheduleId]
        );
        return rows.map(r => ({
            id: String(r['id'] ?? ''),
            scheduleId: String(r['scheduleId'] ?? scheduleId),
            categoryId: r['categoryId'] !== null ? String(r['categoryId']) : null,
            memo: r['memo'] !== null ? String(r['memo']) : null,
            amount: Number(r['amount'] ?? 0),
            isDeleted: Number(r['isDeleted'] ?? 0),
            clientId: r['clientId'] !== null ? String(r['clientId']) : null,
            updatedAt: String(r['updatedAt'] ?? '')
        }));
    }

    private static toTransactionRow(record: SqlRowRecord): ITransactionRow {
        return {
            id: String(record['id'] ?? ''),
            accountId: String(record['accountId'] ?? ''),
            payeeId: String(record['payeeId'] ?? ''),
            date: String(record['date'] ?? ''),
            payee: String(record['payee'] ?? ''),
            memo: String(record['memo'] ?? ''),
            totalAmount: Number(record['totalAmount'] ?? 0),
            status: String(record['status'] ?? ''),
            checkNumber: record['checkNumber'] !== null ? String(record['checkNumber']) : null,
            importHash: String(record['importHash'] ?? ''),
            linkedTransferId:
                record['linkedTransferId'] !== null ? String(record['linkedTransferId']) : null,
            isDeleted: Number(record['isDeleted'] ?? 0),
            deletedAt: record['deletedAt'] !== null ? String(record['deletedAt']) : null,
            clientId: record['clientId'] !== null ? String(record['clientId']) : null,
            createdAt: record['createdAt'] !== null ? String(record['createdAt']) : null,
            updatedAt: String(record['updatedAt'] ?? '')
        };
    }

    private static toScheduleRow(record: SqlRowRecord): IScheduleRow {
        return {
            id: String(record['id'] ?? ''),
            accountId: String(record['accountId'] ?? ''),
            payee: String(record['payee'] ?? ''),
            amount: Number(record['amount'] ?? 0),
            type: String(record['type'] ?? ''),
            frequency: String(record['frequency'] ?? ''),
            paymentMethod: String(record['paymentMethod'] ?? ''),
            startDate: String(record['startDate'] ?? ''),
            endDate: record['endDate'] !== null ? String(record['endDate']) : null,
            nextDueDate: String(record['nextDueDate'] ?? ''),
            lastOccurredDate:
                record['lastOccurredDate'] !== null ? String(record['lastOccurredDate']) : null,
            memo: String(record['memo'] ?? ''),
            autoPost: Number(record['autoPost'] ?? 0),
            isActive: Number(record['isActive'] ?? 1),
            isDeleted: Number(record['isDeleted'] ?? 0),
            clientId: record['clientId'] !== null ? String(record['clientId']) : null,
            createdAt: record['createdAt'] !== null ? String(record['createdAt']) : null,
            updatedAt: String(record['updatedAt'] ?? '')
        };
    }

    private static toTimestampMs(value: SqlValue | undefined): number {
        if (typeof value !== 'string' || value.length === 0) return 0;
        const ms = new Date(value).getTime();
        return Number.isFinite(ms) ? ms : 0;
    }

    // ── DB write helpers ──────────────────────────────────────────────────────

    private static insertNamedRow(
        db: Database,
        table: string,
        columns: ReadonlyArray<string>,
        row: SqlRowRecord
    ): void {
        const placeholders = columns.map(() => '?').join(', ');
        const values = columns.map(c => row[c] ?? null);
        db.run(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`, values);
    }

    private static updateNamedRow(
        db: Database,
        table: string,
        columns: ReadonlyArray<string>,
        pkColumn: string,
        row: SqlRowRecord
    ): void {
        const updateCols = columns.filter(c => c !== pkColumn);
        const setClause = updateCols.map(c => `${c} = ?`).join(', ');
        const values = updateCols.map(c => row[c] ?? null);
        values.push(row[pkColumn] ?? null);
        db.run(`UPDATE ${table} SET ${setClause} WHERE ${pkColumn} = ?`, values);
    }
}
