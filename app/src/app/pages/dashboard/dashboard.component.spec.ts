import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AccountType, TransactionStatus } from '@core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth/auth.service';
import { LedgerStore } from '../../services/ledger-store/ledger.store';
import { SyncService } from '../../services/sync/sync.service';
import { ThemeService } from '../../services/theme/theme.service';
import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent', () => {
    let component: DashboardComponent;
    let fixture: ComponentFixture<DashboardComponent>;

    const mockTransactions = signal([
        {
            id: 'tx-1',
            accountId: 'acc-1',
            date: '2026-08-01',
            payee: 'Direct Deposit',
            totalAmount: 500000,
            status: TransactionStatus.Cleared,
            splits: []
        },
        {
            id: 'tx-2',
            accountId: 'acc-1',
            date: '2026-08-05',
            payee: 'Rent',
            totalAmount: -200000,
            status: TransactionStatus.Cleared,
            splits: []
        }
    ]);

    const mockAccounts = signal([
        {
            id: 'acc-1',
            name: 'Checking',
            institutionName: 'Chase',
            type: AccountType.Checking,
            clearedBalance: 300000,
            pendingBalance: 300000,
            isActive: true,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
            deletedAt: null
        },
        {
            id: 'acc-2',
            name: 'Savings',
            institutionName: 'Marcus',
            type: AccountType.Savings,
            clearedBalance: 1000000,
            pendingBalance: 1000000,
            isActive: true,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
            deletedAt: null
        }
    ]);

    const mockSchedules = signal([
        {
            id: 'sch-1',
            payee: 'Electric Bill',
            amount: -12000,
            frequency: 'monthly',
            startDate: '2026-08-15',
            nextDueDate: '2026-09-15'
        }
    ]);

    beforeEach(async () => {
        const mockAuth = {
            currentUser: signal({
                displayName: 'Alex Mercer',
                email: 'alex@example.com'
            }),
            accessToken: signal(null),
            isGoogleDriveConnected: signal(false)
        };

        const mockStore = {
            transactions: mockTransactions,
            accounts: mockAccounts,
            schedules: mockSchedules,
            payees: signal([]),
            isInitialized: signal(true),
            isLoading: signal(false),
            syncStatus: signal('synced'),
            authError: signal(false),
            hasLocalFallback: signal(true),
            syncConflicts: signal([]),
            mergeCount: signal(0)
        };

        const mockSync = {
            isSyncing: signal(false),
            getSyncStatus: () => ({ lastSyncTime: Date.now() })
        };

        await TestBed.configureTestingModule({
            imports: [DashboardComponent],
            providers: [
                provideRouter([]),
                ThemeService,
                { provide: AuthService, useValue: mockAuth },
                { provide: LedgerStore, useValue: mockStore },
                { provide: SyncService, useValue: mockSync }
            ]
        }).compileComponents();

        mockAccounts.set([
            {
                id: 'acc-1',
                name: 'Checking',
                institutionName: 'Chase',
                type: AccountType.Checking,
                clearedBalance: 300000,
                pendingBalance: 300000,
                isActive: true,
                createdAt: '2026-01-01',
                updatedAt: '2026-01-01',
                deletedAt: null
            },
            {
                id: 'acc-2',
                name: 'Savings',
                institutionName: 'Marcus',
                type: AccountType.Savings,
                clearedBalance: 1000000,
                pendingBalance: 1000000,
                isActive: true,
                createdAt: '2026-01-01',
                updatedAt: '2026-01-01',
                deletedAt: null
            }
        ]);
        mockTransactions.set([
            {
                id: 'tx-1',
                accountId: 'acc-1',
                date: '2026-08-01',
                payee: 'Direct Deposit',
                totalAmount: 500000,
                status: TransactionStatus.Cleared,
                splits: []
            },
            {
                id: 'tx-2',
                accountId: 'acc-1',
                date: '2026-08-05',
                payee: 'Rent',
                totalAmount: -200000,
                status: TransactionStatus.Cleared,
                splits: []
            }
        ]);
        mockSchedules.set([
            {
                id: 'sch-1',
                payee: 'Electric Bill',
                amount: -12000,
                frequency: 'monthly',
                startDate: '2026-08-15',
                nextDueDate: '2026-09-15'
            }
        ]);

        fixture = TestBed.createComponent(DashboardComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('should create the dashboard component', () => {
        expect(component).toBeTruthy();
    });

    it('should display the Portfolio Overview header with personalized greeting', () => {
        const text = fixture.nativeElement.textContent;
        expect(text).toContain('Portfolio');
        expect(text).toContain('Overview');
        expect(text).toContain('Welcome back, Alex!');
    });

    it('should compute net position and cleared balance accurately', () => {
        // 500000 - 200000 = 300000 cents = $3,000.00
        expect(component.netPosition()).toBe(300000);
        expect(component.formattedNetPosition()).toBe('$3,000.00');
        expect(component.clearedBalance()).toBe(300000);
    });

    it('should list primary accounts and upcoming payments', () => {
        expect(component.primaryAccounts().length).toBe(2);
        expect(component.upcomingPayments().length).toBe(1);
        expect(component.upcomingPayments()[0]?.name).toBe('Electric Bill');
    });

    it('should open quick entry popup with or without specific preselected account', () => {
        expect(component.isQuickEntryOpen()).toBe(false);
        expect(component.quickEntryAccountId()).toBeNull();

        component.openQuickEntry('acc-2');
        expect(component.isQuickEntryOpen()).toBe(true);
        expect(component.quickEntryAccountId()).toBe('acc-2');

        component.closeQuickEntry();
        expect(component.isQuickEntryOpen()).toBe(false);
    });

    it('should split primary accounts into heroAccount and remainingAccounts', () => {
        expect(component.heroAccount()?.id).toBe('acc-1');
        expect(component.remainingAccounts().length).toBe(1);
        expect(component.remainingAccounts()[0]?.id).toBe('acc-2');
    });

    it('should sort primary accounts with primary/hero account first', async () => {
        expect(component.primaryAccounts()[0]?.id).toBe('acc-1');

        await component.togglePrimaryAccount('acc-2');
        expect(component.primaryAccountId()).toBe('acc-2');
        expect(component.primaryAccounts()[0]?.id).toBe('acc-2');
        expect(component.heroAccount()?.id).toBe('acc-2');
        expect(component.remainingAccounts()[0]?.id).toBe('acc-1');

        // Toggle again to unstar
        await component.togglePrimaryAccount('acc-2');
        expect(component.primaryAccountId()).toBeNull();
    });

    it('should compute isLoading and render skeleton placeholders while loading', () => {
        const store = TestBed.inject(LedgerStore);
        (store.isLoading as any).set(true);
        fixture.detectChanges();

        expect(component.isLoading()).toBe(true);
        const skeletons = fixture.nativeElement.querySelectorAll('app-skeleton');
        expect(skeletons.length).toBeGreaterThan(0);

        // Zero state should NOT be visible while loading
        const text = fixture.nativeElement.textContent;
        expect(text).not.toContain('No accounts connected');
    });

    it('should only show open and active accounts on the overview page, prioritize starred accounts, and display originating account names on Recent Activity and Upcoming', () => {
        mockAccounts.set([
            {
                id: 'acc-closed',
                name: '2001 Cobra Closed Loan',
                institutionName: 'Ford',
                type: AccountType.AutoLoan,
                clearedBalance: 0,
                pendingBalance: 0,
                isActive: false,
                createdAt: '2026-01-01',
                updatedAt: '2026-01-01',
                deletedAt: null
            },
            {
                id: 'acc-1',
                name: 'Chase Checking',
                institutionName: 'Chase',
                type: AccountType.Checking,
                clearedBalance: 300000,
                pendingBalance: 300000,
                isActive: true,
                createdAt: '2026-01-01',
                updatedAt: '2026-01-01',
                deletedAt: null
            },
            {
                id: 'acc-2',
                name: 'Starred Marcus Savings',
                institutionName: 'Marcus',
                type: AccountType.Savings,
                clearedBalance: 1000000,
                pendingBalance: 1000000,
                isActive: true,
                isFavorite: true,
                createdAt: '2026-01-01',
                updatedAt: '2026-01-01',
                deletedAt: null
            } as any
        ]);
        mockSchedules.set([
            {
                id: 'sch-1',
                accountId: 'acc-1',
                payee: 'Electric Bill',
                amount: -12000,
                frequency: 'monthly',
                startDate: '2026-08-15',
                nextDueDate: '2026-09-15'
            } as any
        ]);
        fixture.detectChanges();

        // Closed account is excluded from activeAccounts and primaryAccounts
        expect(component.activeAccounts().map(a => a.id)).toEqual(['acc-1', 'acc-2']);
        expect(fixture.nativeElement.textContent).not.toContain('2001 Cobra Closed Loan');

        // Starred account (acc-2) is prioritized as the Hero account
        expect(component.heroAccount()?.id).toBe('acc-2');

        // Recent Activity and Upcoming display originating account name
        const txAccountNames = fixture.nativeElement.querySelectorAll(
            '[data-testid="recent-tx-account-name"]'
        );
        expect(txAccountNames.length).toBeGreaterThan(0);
        expect(txAccountNames[0]?.textContent).toContain('Chase Checking');

        const upcomingAccountNames = fixture.nativeElement.querySelectorAll(
            '[data-testid="upcoming-item-account-name"]'
        );
        expect(upcomingAccountNames.length).toBeGreaterThan(0);
        expect(upcomingAccountNames[0]?.textContent).toContain('Chase Checking');
    });

    it('should show zero states only after loading completes and data is confirmed empty', () => {
        const store = TestBed.inject(LedgerStore);
        (store.isLoading as any).set(false);
        mockAccounts.set([]);
        mockTransactions.set([]);
        mockSchedules.set([]);
        fixture.detectChanges();

        expect(component.isLoading()).toBe(false);
        const text = fixture.nativeElement.textContent;
        expect(text).toContain('No accounts connected');
        expect(text).toContain('No transactions recorded yet');
        expect(text).toContain('No scheduled bills due');
    });

    it('should navigate to /accounts?openDialog=true when navigateToAddAccount is called', () => {
        const router = TestBed.inject(Router);
        const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);

        component.navigateToAddAccount();
        expect(navSpy).toHaveBeenCalledWith(['/accounts'], {
            queryParams: { openDialog: 'true' }
        });
    });

    it('should filter dashboard accounts, recent transactions, and upcoming payments via Quick search', () => {
        component.searchQuery.set('Marcus');
        fixture.detectChanges();

        expect(component.primaryAccounts().map(a => a.name)).toEqual(['Savings']);
        expect(component.recentTransactions().length).toBe(0);
        expect(component.upcomingPayments().length).toBe(0);

        // Pressing Enter when a single account matches navigates to that account
        const router = TestBed.inject(Router);
        const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
        component.handleQuickSearchEnter();
        expect(navSpy).toHaveBeenCalledWith(['/accounts', 'acc-2']);

        // Filter transactions
        component.searchQuery.set('Rent');
        fixture.detectChanges();
        expect(component.recentTransactions().map(t => t.payee)).toEqual(['Rent']);

        // Clear search restores all items
        component.clearSearch();
        fixture.detectChanges();
        expect(component.primaryAccounts().length).toBe(2);
        expect(component.recentTransactions().length).toBe(2);
    });
});
