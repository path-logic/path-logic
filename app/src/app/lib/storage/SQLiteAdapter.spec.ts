import { TestBed } from '@angular/core/testing';
import * as fs from 'fs';
import * as path from 'path';
import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it } from 'vitest';
import {
    AccountType,
    Frequency,
    PaymentMethod,
    ScheduleType,
    TransactionStatus,
    type Cents,
    type IAccount,
    type ICategory,
    type IRecurringSchedule,
    type ISODateString,
    type ITransaction
} from '../../core';
import { LedgerStore } from '../../services/ledger-store/ledger.store';
import {
    deleteCategory,
    deleteRecurringSchedule,
    getAllAccounts,
    getAllCategories,
    getAllRecurringSchedules,
    getAllTransactions,
    getTrashedAccounts,
    initDatabase,
    insertAccount,
    insertCategory,
    insertRecurringSchedule,
    insertTransaction,
    purgeAccountCascade,
    resetDatabase,
    softDeleteAccountCascade,
    updateCategory
} from './SQLiteAdapter';

const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const wasmBinary = fs.readFileSync(wasmPath);

describe('SQLiteAdapter & LedgerStore Mortgage Balance Processing', () => {
    beforeEach(async () => {
        if (typeof window !== 'undefined') {
            (window as unknown as Record<string, unknown>)['initSqlJs'] = () =>
                initSqlJs({
                    wasmBinary: wasmBinary.buffer.slice(
                        wasmBinary.byteOffset,
                        wasmBinary.byteOffset + wasmBinary.byteLength
                    ) as ArrayBuffer
                });
        }
        resetDatabase();
        await initDatabase();
    });

    it('computes clearedBalance and pendingBalance from openingBalance + transactions so mortgage payments decrease debt', () => {
        const mortgage: IAccount = {
            id: 'acct-mort-1',
            name: '304 Blackhawk',
            type: AccountType.Mortgage,
            institutionName: 'Chase Home Lending',
            openingBalance: -32290000 as Cents,
            clearedBalance: -32290000 as Cents,
            pendingBalance: -32290000 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        };

        insertAccount(mortgage);

        // Initial state before payments: -$322,900.00 owed
        let accounts = getAllAccounts();
        const initialMort = accounts.find(a => a.id === 'acct-mort-1');
        expect(initialMort?.clearedBalance).toBe(-32290000);
        expect(initialMort?.pendingBalance).toBe(-32290000);

        // Cleared principal payment #1: +$465.24 (+46524 cents) -> reduces debt to -$322,434.76
        const payment1: ITransaction = {
            id: 'tx-mort-p1',
            accountId: 'acct-mort-1',
            payeeId: 'payee-chase',
            date: '2026-02-01' as ISODateString,
            payee: 'Chase Mortgage Payment',
            memo: 'Principal',
            totalAmount: 46524 as Cents,
            status: TransactionStatus.Cleared,
            splits: [{ id: 's-1', categoryId: null, memo: 'Principal', amount: 46524 as Cents }],
            checkNumber: null,
            importHash: 'hash-p1',
            createdAt: '2026-02-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-02-01T00:00:00Z' as ISODateString
        };
        insertTransaction(payment1);

        accounts = getAllAccounts();
        const afterFirst = accounts.find(a => a.id === 'acct-mort-1');
        expect(afterFirst?.clearedBalance).toBe(-32243476);
        expect(afterFirst?.pendingBalance).toBe(-32243476);

        // Pending principal payment #2: +$466.79 (+46679 cents) -> pending debt drops to -$321,967.97
        const payment2: ITransaction = {
            id: 'tx-mort-p2',
            accountId: 'acct-mort-1',
            payeeId: 'payee-chase',
            date: '2026-03-01' as ISODateString,
            payee: 'Chase Mortgage Payment',
            memo: 'Principal',
            totalAmount: 46679 as Cents,
            status: TransactionStatus.Pending,
            splits: [{ id: 's-2', categoryId: null, memo: 'Principal', amount: 46679 as Cents }],
            checkNumber: null,
            importHash: 'hash-p2',
            createdAt: '2026-03-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-03-01T00:00:00Z' as ISODateString
        };
        insertTransaction(payment2);

        accounts = getAllAccounts();
        const afterSecond = accounts.find(a => a.id === 'acct-mort-1');
        expect(afterSecond?.clearedBalance).toBe(-32243476);
        expect(afterSecond?.pendingBalance).toBe(-32196797);
    });

    it('updates LedgerStore.accounts balances immediately when payments or transfers are recorded on a Mortgage', async () => {
        TestBed.configureTestingModule({
            providers: [LedgerStore]
        });
        const store = TestBed.inject(LedgerStore);
        await store.initialize();

        await store.addAccount({
            id: 'acct-chk',
            name: 'Chase Checking',
            type: AccountType.Checking,
            institutionName: 'Chase',
            openingBalance: 1000000 as Cents,
            clearedBalance: 1000000 as Cents,
            pendingBalance: 1000000 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        });

        await store.addAccount({
            id: 'acct-mort',
            name: 'Home Mortgage',
            type: AccountType.Mortgage,
            institutionName: 'Rocket Mortgage',
            openingBalance: -25000000 as Cents,
            clearedBalance: -25000000 as Cents,
            pendingBalance: -25000000 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        });

        // Transfer $1,000.00 principal payment from Checking to Mortgage
        await store.recordTransfer(
            'acct-chk',
            'acct-mort',
            100000,
            '2026-02-01' as ISODateString,
            'Monthly principal payment'
        );

        const updatedChk = store.accounts().find(a => a.id === 'acct-chk');
        const updatedMort = store.accounts().find(a => a.id === 'acct-mort');

        expect(updatedChk?.clearedBalance).toBe(900000);
        // Mortgage balance owed decreased from $250,000.00 (-25000000) to $249,000.00 (-24900000)
        expect(updatedMort?.clearedBalance).toBe(-24900000);
        expect(Math.abs(updatedMort?.clearedBalance ?? 0)).toBe(24900000);
    });

    it('deletes recurring schedules and their splits cleanly', () => {
        const account: IAccount = {
            id: 'acct-chk-rec',
            name: 'Checking',
            type: AccountType.Checking,
            institutionName: 'Chase',
            openingBalance: 0 as Cents,
            clearedBalance: 0 as Cents,
            pendingBalance: 0 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        };
        insertAccount(account);

        const schedule: IRecurringSchedule = {
            id: 'sched-1',
            accountId: 'acct-chk-rec',
            payee: 'Electric Co',
            amount: 12000 as Cents,
            type: ScheduleType.Debit,
            frequency: Frequency.Monthly,
            paymentMethod: PaymentMethod.ElectronicTransfer,
            startDate: '2026-01-01' as ISODateString,
            endDate: null,
            nextDueDate: '2026-02-01' as ISODateString,
            lastOccurredDate: null,
            memo: 'Monthly power',
            autoPost: false,
            isActive: true,
            splits: [{ id: 'rs-1', categoryId: null, memo: 'Utilities', amount: 12000 as Cents }]
        };
        insertRecurringSchedule(schedule);
        expect(getAllRecurringSchedules()).toHaveLength(1);

        deleteRecurringSchedule('sched-1');
        expect(getAllRecurringSchedules()).toHaveLength(0);
    });

    it('returns soft-deleted accounts in getTrashedAccounts and purges cascades completely', () => {
        const account: IAccount = {
            id: 'acct-trash',
            name: 'Old Savings',
            type: AccountType.Savings,
            institutionName: 'Ally',
            openingBalance: 50000 as Cents,
            clearedBalance: 50000 as Cents,
            pendingBalance: 50000 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        };
        insertAccount(account);
        insertRecurringSchedule({
            id: 'sched-trash',
            accountId: 'acct-trash',
            payee: 'Auto Transfer',
            amount: 5000 as Cents,
            type: ScheduleType.Debit,
            frequency: Frequency.Monthly,
            paymentMethod: PaymentMethod.ElectronicTransfer,
            startDate: '2026-01-01' as ISODateString,
            endDate: null,
            nextDueDate: '2026-02-01' as ISODateString,
            lastOccurredDate: null,
            memo: '',
            autoPost: false,
            isActive: true,
            splits: []
        });

        softDeleteAccountCascade('acct-trash');
        expect(getAllAccounts()).toHaveLength(0);
        expect(getTrashedAccounts().map(a => a.id)).toEqual(['acct-trash']);

        purgeAccountCascade('acct-trash');
        expect(getTrashedAccounts()).toHaveLength(0);
        expect(getAllRecurringSchedules()).toHaveLength(0);
    });

    it('preserves linkedTransferId, null checkNumber, timestamps, and batched splits in getAllTransactions', () => {
        insertAccount({
            id: 'acct-tx',
            name: 'Main Checking',
            type: AccountType.Checking,
            institutionName: 'Chase',
            openingBalance: 0 as Cents,
            clearedBalance: 0 as Cents,
            pendingBalance: 0 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        });

        insertTransaction({
            id: 'tx-xfer-1',
            accountId: 'acct-tx',
            payeeId: 'payee-1',
            date: '2026-05-10' as ISODateString,
            payee: 'Transfer to Savings',
            memo: 'May transfer',
            totalAmount: -25000 as Cents,
            status: TransactionStatus.Cleared,
            checkNumber: null,
            importHash: 'hash-xfer-1',
            linkedTransferId: 'xfer-abc',
            splits: [{ id: 'sp-a', categoryId: null, memo: 'Leg A', amount: -25000 as Cents }],
            createdAt: '2026-05-10T12:00:00Z' as ISODateString,
            updatedAt: '2026-05-10T12:30:00Z' as ISODateString
        });

        const [tx] = getAllTransactions();
        expect(tx?.checkNumber).toBeNull();
        expect(tx?.linkedTransferId).toBe('xfer-abc');
        expect(tx?.createdAt).toBe('2026-05-10T12:00:00Z');
        expect(tx?.updatedAt).toBe('2026-05-10T12:30:00Z');
        expect(tx?.splits).toHaveLength(1);
    });

    it('supports updating and soft-deleting categories cleanly', () => {
        const cat: ICategory = {
            id: 'cat-custom-1',
            parentId: null,
            name: 'Pets',
            description: 'Pet care',
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        };
        insertCategory(cat);
        updateCategory({ ...cat, name: 'Animals & Pets', description: 'Vet & food' });
        expect(getAllCategories().find(c => c.id === 'cat-custom-1')?.name).toBe('Animals & Pets');

        deleteCategory('cat-custom-1');
        expect(getAllCategories().find(c => c.id === 'cat-custom-1')).toBeUndefined();
    });
});
