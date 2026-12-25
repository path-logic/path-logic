import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { TransactionTableComponent } from './transaction-table.component';

describe('TransactionTableComponent', () => {
    let component: TransactionTableComponent;
    let fixture: ComponentFixture<TransactionTableComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [TransactionTableComponent]
        }).compileComponents();

        fixture = TestBed.createComponent(TransactionTableComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('data', []);
        fixture.detectChanges();
    });

    it('should create the table component', () => {
        expect(component).toBeTruthy();
    });

    it('should render skeleton loading rows when isLoading is true', () => {
        fixture.componentRef.setInput('isLoading', true);
        fixture.detectChanges();

        const skeletons = fixture.nativeElement.querySelectorAll('app-skeleton');
        expect(skeletons.length).toBeGreaterThan(0);

        // Empty state should NOT be visible while loading
        const emptyStateText = fixture.nativeElement.textContent;
        expect(emptyStateText).not.toContain('Ledger is empty');
    });

    it('should render empty state only after loading finishes and data is empty', () => {
        fixture.componentRef.setInput('isLoading', false);
        fixture.componentRef.setInput('data', []);
        fixture.detectChanges();

        const skeletons = fixture.nativeElement.querySelectorAll('app-skeleton');
        expect(skeletons.length).toBe(0);

        const text = fixture.nativeElement.textContent;
        expect(text).toContain('Ledger is empty');
    });

    it('should calculate dividerRowIndex and display TODAY divider label', () => {
        const now = new Date();
        const yesterday = new Date(now);
        yesterday.setDate(yesterday.getDate() - 1);
        const tomorrow = new Date(now);
        tomorrow.setDate(tomorrow.getDate() + 1);

        const mockTransactions: Array<any> = [
            {
                id: 'tx-1',
                accountId: 'acc-1',
                date: yesterday.toISOString().slice(0, 10),
                payee: 'Store 1',
                totalAmount: 1000,
                status: 'cleared',
                splits: []
            },
            {
                id: 'tx-2',
                accountId: 'acc-1',
                date: tomorrow.toISOString().slice(0, 10),
                payee: 'Store 2',
                totalAmount: 2000,
                status: 'pending',
                splits: []
            }
        ];

        Object.defineProperty(component.virtualizer, 'getVirtualItems', {
            value: () => [{ index: 1, start: 44, size: 76, key: 1 }],
            configurable: true,
            writable: true
        });

        fixture.componentRef.setInput('data', mockTransactions);
        fixture.changeDetectorRef.markForCheck();
        fixture.detectChanges();

        expect(component.dividerRowIndex()).toBe(1);
        expect(fixture.nativeElement.innerHTML).toContain('TODAY');
        expect(fixture.nativeElement.innerHTML).not.toContain('End of Today');
    });

    it('starts running balance from openingBalance so mortgage payments decrease the owed balance instead of adding from zero', () => {
        const now = new Date();
        const d1 = new Date(now);
        d1.setDate(d1.getDate() - 10);
        const d2 = new Date(now);
        d2.setDate(d2.getDate() - 5);

        const mortgagePayments: Array<any> = [
            {
                id: 'mort-tx-1',
                accountId: 'acc-mort',
                date: d1.toISOString().slice(0, 10),
                payee: 'Chase Mortgage',
                memo: 'Principal Payment 1',
                totalAmount: 46524,
                status: 'reconciled',
                splits: []
            },
            {
                id: 'mort-tx-2',
                accountId: 'acc-mort',
                date: d2.toISOString().slice(0, 10),
                payee: 'Chase Mortgage',
                memo: 'Principal Payment 2',
                totalAmount: 46679,
                status: 'cleared',
                splits: []
            }
        ];

        fixture.componentRef.setInput('openingBalance', -32290000);
        fixture.componentRef.setInput('accountType', 'mortgage');
        fixture.componentRef.setInput('data', mortgagePayments);
        fixture.detectChanges();

        const rows = component.sortedDataWithBalances();
        expect(rows.length).toBe(2);
        // -32290000 + 46524 = -32243476 ($322,434.76 owed, decreased from $322,900.00)
        expect(rows[0]?.runningBalance).toBe(-32243476);
        // -32243476 + 46679 = -32196797 ($321,967.97 owed, decreased further)
        expect(rows[1]?.runningBalance).toBe(-32196797);
        expect(component.formatRunningBalance(rows[0]!.runningBalance)).toBe('$322,434.76');
        expect(component.formatRunningBalance(rows[1]!.runningBalance)).toBe('$321,967.97');
    });

    it('anchors window to latest transaction date for historical accounts older than 6 months', () => {
        const historicalTxs: Array<any> = [
            {
                id: 'old-1',
                accountId: 'acc-hist',
                date: '2022-05-01',
                payee: 'Old Vendor',
                totalAmount: -5000,
                status: 'reconciled',
                splits: []
            },
            {
                id: 'old-2',
                accountId: 'acc-hist',
                date: '2022-06-15',
                payee: 'Old Vendor 2',
                totalAmount: -3000,
                status: 'reconciled',
                splits: []
            }
        ];

        fixture.componentRef.setInput('data', historicalTxs);
        fixture.detectChanges();

        expect(component.windowedData().length).toBe(2);
    });

    it('does not revert Reconciled status when toggleTransactionStatus is called', async () => {
        const reconciledTx: any = {
            id: 'tx-rec',
            accountId: 'acc-1',
            date: '2026-08-01',
            payee: 'Locked Tx',
            totalAmount: -1000,
            status: 'reconciled',
            splits: []
        };

        await component.toggleTransactionStatus(reconciledTx);
        // Should be a no-op and not throw or change status
        expect(reconciledTx.status).toBe('reconciled');
    });
});
