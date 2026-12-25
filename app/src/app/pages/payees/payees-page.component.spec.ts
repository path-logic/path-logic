import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ICategory, IPayee, IRecurringSchedule, ISODateString, ITransaction } from '@core';
import { TransactionStatus } from '@core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth/auth.service';
import { LedgerStore } from '../../services/ledger-store/ledger.store';
import { SyncService } from '../../services/sync/sync.service';
import { PayeesPageComponent } from './payees-page.component';

describe('PayeesPageComponent', () => {
    let component: PayeesPageComponent;
    let fixture: ComponentFixture<PayeesPageComponent>;

    const mockPayees = signal<Array<IPayee>>([
        {
            id: 'p-1',
            name: 'Starbucks #1234',
            address: '123 Main St',
            city: 'Austin',
            state: 'TX',
            zipCode: '78701',
            latitude: null,
            longitude: null,
            website: null,
            phone: null,
            notes: null,
            defaultCategoryId: null,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        },
        {
            id: 'p-2',
            name: 'Starbucks',
            address: null,
            city: 'Austin',
            state: 'TX',
            zipCode: null,
            latitude: null,
            longitude: null,
            website: null,
            phone: null,
            notes: null,
            defaultCategoryId: null,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        }
    ]);

    const mockTransactions = signal<Array<ITransaction>>([]);
    const mockSchedules = signal<Array<IRecurringSchedule>>([]);
    const mockCategories = signal<Array<ICategory>>([
        {
            id: 'cat-coffee',
            parentId: null,
            name: 'Coffee & Dining',
            description: null,
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z' as ISODateString,
            updatedAt: '2026-01-01T00:00:00Z' as ISODateString
        }
    ]);

    const mockLedgerStore = {
        payees: mockPayees,
        transactions: mockTransactions,
        schedules: mockSchedules,
        categories: mockCategories,
        accounts: signal([{ id: 'acc-1', name: 'Main Checking' }]),
        isInitialized: signal(true),
        isLoading: signal(false),
        syncStatus: signal('synced'),
        authError: signal(false),
        hasLocalFallback: signal(true),
        syncConflicts: signal([]),
        mergeCount: signal(0),
        mergePayees: vi.fn().mockResolvedValue({ affectedTransactions: 0, affectedSchedules: 0 }),
        deletePayee: vi.fn().mockImplementation(async (id: string) => {
            mockPayees.update(list => list.filter(p => p.id !== id));
        })
    };

    const mockAuth = {
        currentUser: signal({
            displayName: 'Alex Mercer',
            email: 'alex@example.com'
        }),
        accessToken: signal(null),
        isGoogleDriveConnected: signal(false)
    };

    const mockSync = {
        isSyncing: signal(false),
        getSyncStatus: () => ({ lastSyncTime: Date.now() })
    };

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [PayeesPageComponent],
            providers: [
                provideRouter([]),
                { provide: AuthService, useValue: mockAuth },
                { provide: LedgerStore, useValue: mockLedgerStore },
                { provide: SyncService, useValue: mockSync }
            ]
        }).compileComponents();

        fixture = TestBed.createComponent(PayeesPageComponent);
        component = fixture.componentInstance;
        mockLedgerStore.isLoading.set(false);
        mockLedgerStore.deletePayee.mockClear();
        mockPayees.set([
            {
                id: 'p-1',
                name: 'Starbucks #1234',
                address: '123 Main St',
                city: 'Austin',
                state: 'TX',
                zipCode: '78701',
                latitude: null,
                longitude: null,
                website: 'starbucks.com',
                phone: null,
                notes: null,
                defaultCategoryId: 'cat-coffee',
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z'
            },
            {
                id: 'p-2',
                name: 'Starbucks',
                address: null,
                city: 'Austin',
                state: 'TX',
                zipCode: null,
                latitude: null,
                longitude: null,
                website: 'javascript:alert(1)',
                phone: null,
                notes: null,
                defaultCategoryId: null,
                createdAt: '2026-01-01T00:00:00Z',
                updatedAt: '2026-01-01T00:00:00Z'
            }
        ]);
        mockTransactions.set([
            {
                id: 'tx-1',
                accountId: 'acc-1',
                payeeId: 'p-1',
                payee: 'Starbucks #1234',
                date: '2026-08-12' as ISODateString,
                memo: 'Morning Latte',
                totalAmount: -650,
                status: TransactionStatus.Cleared,
                splits: [],
                checkNumber: null,
                importHash: 'h-1',
                createdAt: '2026-08-12T00:00:00Z' as ISODateString,
                updatedAt: '2026-08-12T00:00:00Z' as ISODateString
            }
        ]);
        fixture.detectChanges();
    });

    it('should create PayeesPageComponent', () => {
        expect(component).toBeTruthy();
    });

    it('should filter payees based on search query', () => {
        expect(component.filteredPayees().length).toBe(2);

        component.searchQuery.set('#1234');
        expect(component.filteredPayees().length).toBe(1);
        expect(component.filteredPayees()[0]?.name).toBe('Starbucks #1234');
    });

    it('should expand and collapse payee details', () => {
        expect(component.expandedId()).toBeNull();

        component.toggleExpand('p-1');
        expect(component.expandedId()).toBe('p-1');

        component.toggleExpand('p-1');
        expect(component.expandedId()).toBeNull();
    });

    it('should open merge dialog and preselect source payee on desktop viewports', () => {
        Object.defineProperty(window, 'innerWidth', { value: 1024, writable: true });
        expect(component.isMergeDialogOpen()).toBe(false);

        component.openMergePayees('p-1');
        expect(component.isMergeDialogOpen()).toBe(true);
        expect(component.preselectedMergeSourceId()).toBe('p-1');
    });

    it('should compute isLoading and display skeleton placeholders while loading', () => {
        mockLedgerStore.isLoading.set(true);
        fixture.detectChanges();

        expect(component.isLoading()).toBe(true);
        const skeletons = fixture.nativeElement.querySelectorAll('app-skeleton');
        expect(skeletons.length).toBeGreaterThan(0);

        // Zero state should NOT be visible while loading
        const text = fixture.nativeElement.textContent;
        expect(text).not.toContain('No payees registered yet');
    });

    it('should display zero state only after loading completes and payees list is empty', () => {
        mockLedgerStore.isLoading.set(false);
        mockPayees.set([]);
        fixture.detectChanges();

        expect(component.isLoading()).toBe(false);
        const text = fixture.nativeElement.textContent;
        expect(text).toContain('No payees registered yet');
    });

    it('should NOT open merge dialog on mobile viewports (< 768px)', () => {
        Object.defineProperty(window, 'innerWidth', { value: 390, writable: true });
        component.isMergeDialogOpen.set(false);

        component.openMergePayees('p-1');
        expect(component.isMergeDialogOpen()).toBe(false);
    });

    it('should include or completely exclude merge buttons from DOM based on isMediumOrLarge signal', () => {
        component.isMediumOrLarge.set(true);
        fixture.detectChanges();
        let mergeHeaderBtn = fixture.nativeElement.querySelector('button i.pi-clone');
        expect(mergeHeaderBtn).toBeTruthy();

        component.isMediumOrLarge.set(false);
        fixture.detectChanges();
        mergeHeaderBtn = fixture.nativeElement.querySelector('button i.pi-clone');
        expect(mergeHeaderBtn).toBeNull();
    });

    it('should close expanded rows when merge completes', () => {
        component.expandedId.set('p-1');
        component.handlePayeesMerged();
        expect(component.expandedId()).toBeNull();
    });

    it('should resolve defaultCategoryId to category name and bind sanitized https website URL', () => {
        const badge = fixture.nativeElement.querySelector(
            '[data-testid="payee-category-badge"]'
        ) as HTMLElement;
        expect(badge).toBeTruthy();
        expect(badge.textContent).toContain('Coffee & Dining');

        component.toggleExpand('p-1');
        fixture.detectChanges();

        const websiteLink = fixture.nativeElement.querySelector(
            '[data-testid="payee-website-link"]'
        ) as HTMLAnchorElement;
        expect(websiteLink).toBeTruthy();
        expect(websiteLink.getAttribute('href')).toBe('https://starbucks.com/');
        expect(websiteLink.getAttribute('href')).not.toBe('#');

        // Unsafe javascript: URL is rejected
        expect(component.getSanitizedWebsiteUrl('javascript:alert(1)')).toBeNull();
        expect(component.getSanitizedWebsiteUrl('http://example.com/shop')).toBe(
            'https://example.com/shop'
        );
    });

    it('should open Transaction History modal showing matching payee transactions', () => {
        component.toggleExpand('p-1');
        fixture.detectChanges();

        const historyBtn = fixture.nativeElement.querySelector(
            '[data-testid="payee-history-btn"]'
        ) as HTMLButtonElement;
        expect(historyBtn).toBeTruthy();
        historyBtn.click();
        fixture.detectChanges();

        const dialog = fixture.nativeElement.querySelector(
            '[data-testid="payee-history-dialog"]'
        ) as HTMLElement;
        expect(dialog).toBeTruthy();
        expect(dialog.textContent).toContain('Starbucks #1234');
        expect(dialog.textContent).toContain('Morning Latte');
        expect(dialog.textContent).toContain('Main Checking');

        component.closeTransactionHistory();
        fixture.detectChanges();
        expect(
            fixture.nativeElement.querySelector('[data-testid="payee-history-dialog"]')
        ).toBeNull();
    });

    it('should confirm and delete a payee via Delete Payee confirmation modal', async () => {
        component.toggleExpand('p-1');
        fixture.detectChanges();

        const deleteBtn = fixture.nativeElement.querySelector(
            '[data-testid="delete-payee-btn"]'
        ) as HTMLButtonElement;
        expect(deleteBtn).toBeTruthy();
        deleteBtn.click();
        fixture.detectChanges();

        const confirmModal = fixture.nativeElement.querySelector(
            '[data-testid="delete-payee-confirm-dialog"]'
        ) as HTMLElement;
        expect(confirmModal).toBeTruthy();

        const confirmBtn = fixture.nativeElement.querySelector(
            '[data-testid="confirm-delete-payee-btn"]'
        ) as HTMLButtonElement;
        confirmBtn.click();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(mockLedgerStore.deletePayee).toHaveBeenCalledWith('p-1');
        expect(component.isDeleteConfirmOpen()).toBe(false);
    });

    it('should remove window resize event listener on destroy', () => {
        const removeSpy = vi.spyOn(window, 'removeEventListener');
        fixture.destroy();
        expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));
        removeSpy.mockRestore();
    });
});
