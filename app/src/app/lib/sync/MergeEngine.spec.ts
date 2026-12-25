import * as fs from 'fs';
import * as path from 'path';
import type { Database, SqlJsStatic } from 'sql.js';
import initSqlJs from 'sql.js';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { runMaintenanceForDb, SQL_QUERIES } from '../storage/SQLiteAdapter';
import { SQLiteMergeEngine } from './MergeEngine';

const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const wasmBinary = fs.readFileSync(wasmPath);

let SQL: SqlJsStatic;

async function createInitializedDb(): Promise<Database> {
    const db = new SQL.Database();
    await runMaintenanceForDb(db);
    return db;
}

describe('SQLiteMergeEngine', () => {
    let localDb: Database;
    let remoteDb: Database;

    beforeAll(async () => {
        SQL = await initSqlJs({
            wasmBinary: wasmBinary.buffer.slice(
                wasmBinary.byteOffset,
                wasmBinary.byteOffset + wasmBinary.byteLength
            ) as ArrayBuffer
        });
    });

    beforeEach(async () => {
        localDb = await createInitializedDb();
        remoteDb = await createInitializedDb();
    });

    afterEach(() => {
        localDb.close();
        remoteDb.close();
    });

    it('merges transactions with 15 params including linkedTransferId and splits using transactionId', async () => {
        const ts = '2026-08-10T10:00:00.000Z';

        remoteDb.run(SQL_QUERIES.INSERT_ACCOUNT, [
            'acc-1',
            'Checking',
            'checking',
            'Chase',
            1,
            null,
            0,
            'remote-client',
            ts,
            ts,
            '1234',
            'CHK',
            50000,
            '2026-01-01',
            'Primary checking',
            1,
            1,
            'acc-linked',
            JSON.stringify({ interestRate: 0.1999, promotionalRates: [] })
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_PAYEE, [
            'payee-1',
            'Grocery Store',
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            null,
            0,
            'remote-client',
            ts,
            ts
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_TRANSACTION, [
            'tx-1',
            'acc-1',
            'payee-1',
            '2026-08-10',
            'Grocery Store',
            'Weekly groceries',
            -12500,
            'cleared',
            '1042',
            'hash-tx-1',
            'xfer-99',
            0,
            'remote-client',
            ts,
            ts
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_SPLIT, [
            'sp-1',
            'tx-1',
            null,
            'Food',
            -10000,
            0,
            'remote-client',
            ts
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_SPLIT, [
            'sp-2',
            'tx-1',
            null,
            'Household',
            -2500,
            0,
            'remote-client',
            ts
        ]);

        const result = await SQLiteMergeEngine.mergeRemoteIntoLocal(remoteDb, localDb, 0);

        expect(result.conflicts).toHaveLength(0);
        expect(result.mergedCount).toBeGreaterThanOrEqual(3);

        // Verify all 9 extended account columns merged
        const accRes = localDb.exec(
            `SELECT accountNumber, abbreviation, openingBalance, openingDate, notes,
                    isFavorite, isTaxRelated, linkedAccountId, creditCardDetails
             FROM accounts WHERE id = 'acc-1'`
        );
        expect(accRes[0]?.values[0]).toEqual([
            '1234',
            'CHK',
            50000,
            '2026-01-01',
            'Primary checking',
            1,
            1,
            'acc-linked',
            JSON.stringify({ interestRate: 0.1999, promotionalRates: [] })
        ]);

        // Verify transaction + linkedTransferId merged
        const txRes = localDb.exec(
            `SELECT id, linkedTransferId, totalAmount, checkNumber FROM transactions WHERE id = 'tx-1'`
        );
        expect(txRes[0]?.values[0]).toEqual(['tx-1', 'xfer-99', -12500, '1042']);

        // Verify splits merged via transactionId
        const splitRes = localDb.exec(
            `SELECT id, transactionId, amount FROM splits WHERE transactionId = 'tx-1' ORDER BY id ASC`
        );
        expect(splitRes[0]?.values).toEqual([
            ['sp-1', 'tx-1', -10000],
            ['sp-2', 'tx-1', -2500]
        ]);
    });

    it('merges loan_details, transfers, category_aliases, recurring_schedules/recurring_splits, and user_settings', async () => {
        const ts = '2026-08-10T12:00:00.000Z';

        remoteDb.run(SQL_QUERIES.INSERT_CATEGORY, [
            'cat-custom',
            null,
            'Pets',
            'Pet expenses',
            1,
            0,
            'remote-client',
            ts,
            ts
        ]);
        remoteDb.run(SQL_QUERIES.UPSERT_CATEGORY_ALIAS, ['VetClinic', 'cat-custom']);

        remoteDb.run(SQL_QUERIES.INSERT_ACCOUNT, [
            'acc-loan',
            'Home Mortgage',
            'mortgage',
            'Rocket',
            1,
            null,
            0,
            'remote-client',
            ts,
            ts,
            null,
            null,
            -25000000,
            '2025-01-01',
            null,
            0,
            0,
            null,
            null
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_LOAN_DETAILS, [
            'acc-loan',
            25000000,
            0.0625,
            360,
            153900,
            1,
            '2025-01-01',
            JSON.stringify({ escrowIncluded: true }),
            0,
            'remote-client',
            ts,
            ts,
            153900,
            null,
            'monthly',
            'monthly',
            0,
            null,
            null,
            null,
            'cat-custom'
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_TRANSFER, [
            'xfer-1',
            '2026-08-10',
            153900,
            'acc-chk',
            'acc-loan',
            'tx-from',
            'tx-to',
            'Checking',
            'Home Mortgage',
            'August payment',
            0,
            'remote-client',
            ts,
            ts
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_RECURRING_SCHEDULE, [
            'sched-1',
            'acc-loan',
            'Rocket Mortgage',
            153900,
            'debit',
            'monthly',
            'electronic_transfer',
            '2025-01-01',
            null,
            '2026-09-01',
            '2026-08-01',
            'Monthly mortgage',
            1,
            1,
            0,
            'remote-client',
            ts,
            ts
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_RECURRING_SPLIT, [
            'rs-1',
            'sched-1',
            'cat-custom',
            'Principal',
            153900,
            0,
            'remote-client',
            ts
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_USER_SETTING, ['theme', 'dark', ts]);

        const result = await SQLiteMergeEngine.mergeRemoteIntoLocal(remoteDb, localDb, 0);
        expect(result.conflicts).toHaveLength(0);

        const aliasRes = localDb.exec(
            `SELECT categoryId FROM category_aliases WHERE alias = 'VetClinic'`
        );
        expect(aliasRes[0]?.values[0]?.[0]).toBe('cat-custom');

        const loanRes = localDb.exec(
            `SELECT original_amount, interest_rate, interest_category_id FROM loan_details WHERE account_id = 'acc-loan'`
        );
        expect(loanRes[0]?.values[0]).toEqual([25000000, 0.0625, 'cat-custom']);

        const transferRes = localDb.exec(
            `SELECT id, amount, fromAccountId, toAccountId FROM transfers WHERE id = 'xfer-1'`
        );
        expect(transferRes[0]?.values[0]).toEqual(['xfer-1', 153900, 'acc-chk', 'acc-loan']);

        const schedRes = localDb.exec(
            `SELECT id, amount, payee FROM recurring_schedules WHERE id = 'sched-1'`
        );
        expect(schedRes[0]?.values[0]).toEqual(['sched-1', 153900, 'Rocket Mortgage']);

        const recSplitRes = localDb.exec(
            `SELECT id, scheduleId, amount FROM recurring_splits WHERE scheduleId = 'sched-1'`
        );
        expect(recSplitRes[0]?.values[0]).toEqual(['rs-1', 'sched-1', 153900]);

        const settingRes = localDb.exec(`SELECT value FROM user_settings WHERE key = 'theme'`);
        expect(settingRes[0]?.values[0]?.[0]).toBe('dark');
    });

    it('prevents first-sync conflict storm when lastSyncTime === 0 for identical shared transactions', async () => {
        const ts1 = '2026-08-01T10:00:00.000Z';
        const ts2 = '2026-08-02T10:00:00.000Z';

        for (const [db, client, ts] of [
            [localDb, 'local-client', ts1],
            [remoteDb, 'remote-client', ts2]
        ] as const) {
            db.run(SQL_QUERIES.INSERT_TRANSACTION, [
                'tx-shared',
                'acc-1',
                'payee-1',
                '2026-08-01',
                'Coffee Shop',
                'Latte',
                -550,
                'cleared',
                null,
                'hash-shared',
                null,
                0,
                client,
                ts,
                ts
            ]);
            db.run(SQL_QUERIES.INSERT_SPLIT, [
                'sp-shared',
                'tx-shared',
                null,
                'Coffee',
                -550,
                0,
                client,
                ts
            ]);
        }

        const result = await SQLiteMergeEngine.mergeRemoteIntoLocal(remoteDb, localDb, 0);
        expect(result.conflicts).toHaveLength(0);
    });

    it('populates splits and linkedTransferId on both sides when a true transaction conflict occurs', async () => {
        const lastSync = new Date('2026-08-10T08:00:00.000Z').getTime();
        const localTs = '2026-08-10T09:00:00.000Z';
        const remoteTs = '2026-08-10T09:30:00.000Z';

        localDb.run(SQL_QUERIES.INSERT_TRANSACTION, [
            'tx-conflict',
            'acc-1',
            'payee-1',
            '2026-08-10',
            'Target',
            'Local memo',
            -4000,
            'cleared',
            null,
            'hash-c',
            'xfer-local',
            0,
            'local-client',
            localTs,
            localTs
        ]);
        localDb.run(SQL_QUERIES.INSERT_SPLIT, [
            'sp-local-1',
            'tx-conflict',
            null,
            'Local split',
            -4000,
            0,
            'local-client',
            localTs
        ]);

        remoteDb.run(SQL_QUERIES.INSERT_TRANSACTION, [
            'tx-conflict',
            'acc-1',
            'payee-1',
            '2026-08-10',
            'Target',
            'Remote memo',
            -4500,
            'cleared',
            null,
            'hash-c',
            'xfer-remote',
            0,
            'remote-client',
            remoteTs,
            remoteTs
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_SPLIT, [
            'sp-remote-1',
            'tx-conflict',
            null,
            'Remote split A',
            -3000,
            0,
            'remote-client',
            remoteTs
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_SPLIT, [
            'sp-remote-2',
            'tx-conflict',
            null,
            'Remote split B',
            -1500,
            0,
            'remote-client',
            remoteTs
        ]);

        const result = await SQLiteMergeEngine.mergeRemoteIntoLocal(remoteDb, localDb, lastSync);

        expect(result.conflicts).toHaveLength(1);
        const conflict = result.conflicts[0]!;
        expect(conflict.id).toBe('tx-conflict');
        expect(conflict.mine.linkedTransferId).toBe('xfer-local');
        expect(conflict.mine.splits).toEqual([
            { id: 'sp-local-1', categoryId: null, memo: 'Local split', amount: -4000 }
        ]);
        expect(conflict.theirs.linkedTransferId).toBe('xfer-remote');
        expect(conflict.theirs.splits).toEqual([
            { id: 'sp-remote-1', categoryId: null, memo: 'Remote split A', amount: -3000 },
            { id: 'sp-remote-2', categoryId: null, memo: 'Remote split B', amount: -1500 }
        ]);
    });

    it('applies true LWW (remoteMs >= localMs wins) when both sides changed after lastSyncTime on non-transaction tables', async () => {
        const lastSync = new Date('2026-08-10T08:00:00.000Z').getTime();
        const olderAfterSync = '2026-08-10T09:00:00.000Z';
        const newerAfterSync = '2026-08-10T10:00:00.000Z';

        // Account A: remote is newer -> remote wins
        localDb.run(SQL_QUERIES.INSERT_ACCOUNT, [
            'acc-a',
            'Local Name A',
            'checking',
            'Bank',
            1,
            null,
            0,
            'local',
            olderAfterSync,
            olderAfterSync,
            null,
            null,
            0,
            null,
            null,
            0,
            0,
            null,
            null
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_ACCOUNT, [
            'acc-a',
            'Remote Name A',
            'checking',
            'Bank',
            1,
            null,
            0,
            'remote',
            olderAfterSync,
            newerAfterSync,
            null,
            null,
            0,
            null,
            null,
            0,
            0,
            null,
            null
        ]);

        // Account B: local is newer -> local wins
        localDb.run(SQL_QUERIES.INSERT_ACCOUNT, [
            'acc-b',
            'Local Name B',
            'savings',
            'Bank',
            1,
            null,
            0,
            'local',
            olderAfterSync,
            newerAfterSync,
            null,
            null,
            0,
            null,
            null,
            0,
            0,
            null,
            null
        ]);
        remoteDb.run(SQL_QUERIES.INSERT_ACCOUNT, [
            'acc-b',
            'Remote Name B',
            'savings',
            'Bank',
            1,
            null,
            0,
            'remote',
            olderAfterSync,
            olderAfterSync,
            null,
            null,
            0,
            null,
            null,
            0,
            0,
            null,
            null
        ]);

        // User setting: remote is newer -> remote wins
        localDb.run(SQL_QUERIES.INSERT_USER_SETTING, ['currency', 'USD', olderAfterSync]);
        remoteDb.run(SQL_QUERIES.INSERT_USER_SETTING, ['currency', 'EUR', newerAfterSync]);

        const result = await SQLiteMergeEngine.mergeRemoteIntoLocal(remoteDb, localDb, lastSync);
        expect(result.conflicts).toHaveLength(0);

        const nameA = localDb.exec(`SELECT name FROM accounts WHERE id = 'acc-a'`)[0]
            ?.values[0]?.[0];
        const nameB = localDb.exec(`SELECT name FROM accounts WHERE id = 'acc-b'`)[0]
            ?.values[0]?.[0];
        const currency = localDb.exec(`SELECT value FROM user_settings WHERE key = 'currency'`)[0]
            ?.values[0]?.[0];

        expect(nameA).toBe('Remote Name A');
        expect(nameB).toBe('Local Name B');
        expect(currency).toBe('EUR');
    });
});
