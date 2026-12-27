import { TestBed } from '@angular/core/testing';
import { AccountType } from '@core';
import * as fs from 'fs';
import * as path from 'path';
import initSqlJs from 'sql.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { resetDatabase } from '../../lib/storage/SQLiteAdapter';
import { LEDGER_LOCAL_PERSISTENCE_OPS, LedgerStore } from '../ledger-store/ledger.store';
import { DemoModeService } from './demo-mode.service';

const wasmPath = path.resolve(process.cwd(), 'node_modules/sql.js/dist/sql-wasm.wasm');
const wasmBinary = fs.readFileSync(wasmPath);

describe('DemoModeService', () => {
    let service: DemoModeService;
    let ledgerStore: LedgerStore;
    const saveLocalSnapshotMock = vi.fn().mockResolvedValue(undefined);

    beforeEach(() => {
        saveLocalSnapshotMock.mockClear();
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

        TestBed.configureTestingModule({
            providers: [
                LedgerStore,
                DemoModeService,
                {
                    provide: LEDGER_LOCAL_PERSISTENCE_OPS,
                    useValue: { saveLocalSnapshot: saveLocalSnapshotMock }
                }
            ]
        });

        ledgerStore = TestBed.inject(LedgerStore);
        service = TestBed.inject(DemoModeService);
    });

    it('defaults isDemoMode to false', () => {
        expect(service.isDemoMode()).toBe(false);
    });

    it('startDemoSession populates Checking, Savings, Credit Card, and Mortgage accounts with sample data without touching IndexedDB', async () => {
        saveLocalSnapshotMock.mockClear();

        // Pre-set fake userId/passphrase to verify startDemoSession clears them before mutating
        ledgerStore.userId = 'existing-user-id';
        ledgerStore.setVaultPassphrase('existing-passphrase');

        await service.startDemoSession();

        expect(service.isDemoMode()).toBe(true);
        expect(ledgerStore.isInitialized()).toBe(true);
        expect(ledgerStore.userId).toBeNull();
        expect(ledgerStore.vaultPassphrase()).toBeNull();
        expect(ledgerStore.isDirty()).toBe(false);
        expect(ledgerStore.authError()).toBe(false);

        // Verify zero IndexedDB writes occurred
        expect(saveLocalSnapshotMock).not.toHaveBeenCalled();

        // Verify all 4 required account types exist
        const accounts = ledgerStore.accounts();
        expect(accounts.length).toBe(4);
        const types = new Set(accounts.map(a => a.type));
        expect(types.has(AccountType.Checking)).toBe(true);
        expect(types.has(AccountType.Savings)).toBe(true);
        expect(types.has(AccountType.Credit)).toBe(true);
        expect(types.has(AccountType.Mortgage)).toBe(true);

        // Verify categories (default + custom Subscriptions hierarchy), payees, transactions, schedules
        expect(ledgerStore.categories().some(c => c.name === 'Subscriptions')).toBe(true);
        expect(ledgerStore.categories().some(c => c.name === 'Streaming & Cloud')).toBe(true);
        expect(ledgerStore.payees().length).toBeGreaterThanOrEqual(7);
        expect(ledgerStore.transactions().length).toBeGreaterThanOrEqual(8);
        expect(ledgerStore.schedules().length).toBeGreaterThanOrEqual(3);

        // Verify split invariant Sum(splits) === totalAmount on every seeded transaction
        for (const tx of ledgerStore.transactions()) {
            const splitSum = tx.splits.reduce((acc, s) => acc + s.amount, 0);
            expect(splitSum).toBe(tx.totalAmount);
        }
    });

    it('exitDemoSession resets LedgerStore and clears isDemoMode', async () => {
        await service.startDemoSession();
        expect(service.isDemoMode()).toBe(true);
        expect(ledgerStore.accounts().length).toBe(4);

        service.exitDemoSession();

        expect(service.isDemoMode()).toBe(false);
        expect(ledgerStore.isInitialized()).toBe(false);
        expect(ledgerStore.accounts().length).toBe(0);
        expect(ledgerStore.transactions().length).toBe(0);
        expect(ledgerStore.schedules().length).toBe(0);
    });
});
