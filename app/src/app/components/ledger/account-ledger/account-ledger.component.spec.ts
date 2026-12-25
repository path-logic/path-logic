import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    AccountType,
    TransactionStatus,
    type Cents,
    type IAccount,
    type ICategory,
    type IPayee,
    type ISODateString,
    type ITransaction
} from '../../../core';
import { AuthService } from '../../../services/auth/auth.service';
import { ImportOrchestrationService } from '../../../services/import/import-orchestration.service';
import { LedgerStore } from '../../../services/ledger-store/ledger.store';
import { PostHogService } from '../../../services/posthog/posthog.service';
import { SidebarContextService } from '../../../services/sidebar-context/sidebar-context.service';
import { SyncService } from '../../../services/sync/sync.service';
import { AccountLedgerComponent } from './account-ledger.component';

describe('AccountLedgerComponent', () => {
    let component: AccountLedgerComponent;
    let fixture: ComponentFixture<AccountLedgerComponent>;

    const mockAccounts: Array<IAccount> = [
        {
            id: 'acc-1',
            name: 'Main Checking',
            type: AccountType.Checking,
            institutionName: 'Chase',
            clearedBalance: 50000 as Cents,
            pendingBalance: 50000 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        }
    ];

    const mockTransactions: Array<ITransaction> = [
        {
            id: 'tx-1',
            accountId: 'acc-1',
            date: '2026-08-15' as ISODateString,
            payee: 'Whole Foods Market',
            payeeId: 'p-1',
            memo: 'Groceries',
            totalAmount: -4250 as Cents,
            status: TransactionStatus.Cleared,
            splits: [{ id: 's-1', amount: -4250 as Cents, categoryId: 'cat-1', memo: '' }],
            checkNumber: null,
            importHash: 'h-1',
            createdAt: '2026-08-15T00:00:00Z' as ISODateString,
            updatedAt: '2026-08-15T00:00:00Z' as ISODateString
        },
        {
            id: 'tx-2',
            accountId: 'acc-1',
            date: '2026-08-16' as ISODateString,
            payee: 'Coffee Shop',
            payeeId: 'p-2',
            memo: 'Latte',
            totalAmount: -550 as Cents,
            status: TransactionStatus.Pending,
            splits: [{ id: 's-2', amount: -550 as Cents, categoryId: 'cat-2', memo: '' }],
            checkNumber: null,
            importHash: 'h-2',
            createdAt: '2026-08-16T00:00:00Z' as ISODateString,
            updatedAt: '2026-08-16T00:00:00Z' as ISODateString
        }
    ];

    const mockLedgerStore = {
        isInitialized: signal(true),
        isLoading: signal(false),
        accounts: signal(mockAccounts),
        transactions: signal(mockTransactions),
        payees: signal<Array<IPayee>>([]),
        categories: signal<Array<ICategory>>([]),
        syncStatus: signal('idle'),
        authError: signal(null),
        hasLocalFallback: signal(true),
        deleteTransaction: vi.fn(),
        updateTransaction: vi.fn(),
        applyReconciliationBatch: vi.fn()
    };

    const mockImportService = {
        progress: signal({ stage: 'idle', percent: 0, message: '' }),
        matches: signal<Array<any>>([]),
        stats: signal(null),
        unknownCategories: signal<Array<string>>([]),
        handleFile: vi.fn(),
        cancel: vi.fn(),
        reset: vi.fn()
    };

    const mockPostHogService = {
        posthog: {
            capture: vi.fn()
        }
    };

    const mockSyncService = {
        isSyncing: signal(false),
        sync: vi.fn(),
        startAutoSync: vi.fn(),
        stopAutoSync: vi.fn()
    };

    const mockAuthService = {
        user: signal(null),
        isAuthenticated: signal(false),
        logout: vi.fn()
    };

    beforeEach(async () => {
        vi.clearAllMocks();
        mockLedgerStore.accounts.set(mockAccounts);
        mockLedgerStore.transactions.set(mockTransactions);
        mockLedgerStore.isInitialized.set(true);
        mockLedgerStore.isLoading.set(false);

        await TestBed.configureTestingModule({
            imports: [AccountLedgerComponent],
            providers: [
                provideRouter([]),
                { provide: LedgerStore, useValue: mockLedgerStore },
                { provide: ImportOrchestrationService, useValue: mockImportService },
                { provide: PostHogService, useValue: mockPostHogService },
                { provide: SyncService, useValue: mockSyncService },
                { provide: AuthService, useValue: mockAuthService }
            ]
        }).compileComponents();

        fixture = TestBed.createComponent(AccountLedgerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('should create the account ledger component', () => {
        expect(component).toBeTruthy();
    });

    it('should auto-select the first account if none specified', () => {
        expect(component.activeAccount()?.id).toBe('acc-1');
    });

    it('should filter transactions by status correctly', () => {
        component.setStatusFilter('all');
        expect(component.filteredTransactions().length).toBe(2);

        component.setStatusFilter('cleared');
        expect(component.filteredTransactions().length).toBe(1);
        expect(component.filteredTransactions()[0]?.id).toBe('tx-1');

        component.setStatusFilter('pending');
        expect(component.filteredTransactions().length).toBe(1);
        expect(component.filteredTransactions()[0]?.id).toBe('tx-2');
    });

    it('should open mobile fast entry sheet for new transaction', () => {
        component.openNewTransactionMobile();
        expect(component.isMobileEntrySheetOpen()).toBe(true);
        expect(component.editingTransaction()).toBeNull();
    });

    it('should open mobile fast entry sheet for edit transaction', () => {
        const tx = mockTransactions[0]!;
        component.openEditTransactionMobile(tx);
        expect(component.isMobileEntrySheetOpen()).toBe(true);
        expect(component.editingTransaction()).toEqual(tx);
    });

    it('should disable openReconciliation when no import matches exist, and open when matches exist', () => {
        expect(component.canReconcile()).toBe(false);
        component.openReconciliation();
        expect(component.reconciliationOpen()).toBe(false);

        // When matches exist
        mockImportService.matches.set([
            {
                type: 'none',
                parsedTx: { date: '2026-08-15', payee: 'Test', amount: 100 },
                confidence: 1,
                existingTxId: null
            } as any
        ]);
        expect(component.canReconcile()).toBe(true);
        component.openReconciliation();
        expect(component.reconciliationOpen()).toBe(true);
    });

    it('should include or exclude import and reconciliation dialogs based on isMediumOrLarge signal', () => {
        component.isMediumOrLarge.set(true);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('express-import-dialog')).toBeTruthy();
        expect(fixture.nativeElement.querySelector('reconciliation-dialog')).toBeTruthy();

        component.isMediumOrLarge.set(false);
        fixture.detectChanges();
        expect(fixture.nativeElement.querySelector('express-import-dialog')).toBeNull();
        expect(fixture.nativeElement.querySelector('reconciliation-dialog')).toBeNull();
    });

    it('should register sidebar tools template with SidebarContextService', () => {
        const sidebarContext = TestBed.inject(SidebarContextService);
        expect(sidebarContext.hasContext()).toBe(true);
        expect(sidebarContext.customTemplate()).toBeTruthy();
    });

    it('should compute isLoading based on ledgerStore initialization and loading state', () => {
        mockLedgerStore.isInitialized.set(false);
        expect(component.isLoading()).toBe(true);

        mockLedgerStore.isInitialized.set(true);
        mockLedgerStore.isLoading.set(true);
        expect(component.isLoading()).toBe(true);

        mockLedgerStore.isLoading.set(false);
        expect(component.isLoading()).toBe(false);
    });

    it('should clear sidebar context on destroy', () => {
        const sidebarContext = TestBed.inject(SidebarContextService);
        expect(sidebarContext.hasContext()).toBe(true);

        fixture.destroy();
        expect(sidebarContext.hasContext()).toBe(false);
        expect(sidebarContext.customTemplate()).toBeNull();
    });

    it('includes openingBalance in clearedBalance and getAccountBalance so mortgage payments decrease the balance owed', () => {
        const mortgageAccount: IAccount = {
            id: 'acc-mort',
            name: '304 Blackhawk',
            type: AccountType.Mortgage,
            institutionName: 'Chase',
            openingBalance: -32290000 as Cents,
            clearedBalance: -32196797 as Cents,
            pendingBalance: -32196797 as Cents,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        };

        const mortgageTxs: Array<ITransaction> = [
            {
                id: 'mtx-1',
                accountId: 'acc-mort',
                date: '2026-07-01' as ISODateString,
                payee: 'Chase Mortgage',
                payeeId: 'p-m1',
                memo: 'Principal',
                totalAmount: 46524 as Cents,
                status: TransactionStatus.Reconciled,
                splits: [{ id: 'ms-1', amount: 46524 as Cents, categoryId: null, memo: '' }],
                checkNumber: null,
                importHash: 'mh-1',
                createdAt: '2026-07-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-07-01T00:00:00Z' as ISODateString
            },
            {
                id: 'mtx-2',
                accountId: 'acc-mort',
                date: '2026-08-01' as ISODateString,
                payee: 'Chase Mortgage',
                payeeId: 'p-m1',
                memo: 'Principal',
                totalAmount: 46679 as Cents,
                status: TransactionStatus.Cleared,
                splits: [{ id: 'ms-2', amount: 46679 as Cents, categoryId: null, memo: '' }],
                checkNumber: null,
                importHash: 'mh-2',
                createdAt: '2026-08-01T00:00:00Z' as ISODateString,
                updatedAt: '2026-08-01T00:00:00Z' as ISODateString
            }
        ];

        mockLedgerStore.accounts.set([mortgageAccount]);
        mockLedgerStore.transactions.set(mortgageTxs);
        component.activeAccountId.set('acc-mort');
        fixture.detectChanges();

        // Opening -32290000 + 46524 + 46679 = -32196797 (NOT +93203!)
        expect(component.clearedBalance()).toBe(-32196797);
        expect(component.getAccountBalance('acc-mort')).toBe(-32196797);
    });

    it('computes pendingBalance from unfiltered account transactions and renders p-toast', () => {
        component.setStatusFilter('cleared');
        fixture.detectChanges();

        // tx-2 (-550) is Pending; pendingBalance must stay -550 even when filtered to Cleared
        expect(component.pendingBalance()).toBe(-550);
        expect(fixture.nativeElement.querySelector('p-toast')).toBeTruthy();
    });
});
