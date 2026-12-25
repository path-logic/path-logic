import type { WritableSignal } from '@angular/core';
import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../../../services/auth/auth.service';
import { LedgerStore } from '../../../../services/ledger-store/ledger.store';
import { SecurityManagerService } from '../../../../services/security-manager/security-manager.service';
import { SyncService } from '../../../../services/sync/sync.service';
import {
    DevMaintenanceComponent,
    DevMaintenanceStorageService,
    MaintenanceConfirmAction
} from './dev-maintenance.component';

describe('DevMaintenanceComponent', () => {
    let component: DevMaintenanceComponent;
    let fixture: ComponentFixture<DevMaintenanceComponent>;

    let mockAccessToken: WritableSignal<string | null>;
    let mockIsInitialized: WritableSignal<boolean>;
    let mockAccounts: WritableSignal<Array<Record<string, unknown>>>;
    let mockPayees: WritableSignal<Array<Record<string, unknown>>>;
    let mockCategories: WritableSignal<Array<Record<string, unknown>>>;

    let mockAuthService: {
        accessToken: WritableSignal<string | null>;
        currentUser: WritableSignal<Record<string, unknown>>;
        isLoggedIn: WritableSignal<boolean>;
    };

    let mockLedgerStore: {
        isInitialized: WritableSignal<boolean>;
        initialize: ReturnType<typeof vi.fn>;
        reset: ReturnType<typeof vi.fn>;
        accounts: WritableSignal<Array<Record<string, unknown>>>;
        payees: WritableSignal<Array<Record<string, unknown>>>;
        categories: WritableSignal<Array<Record<string, unknown>>>;
        transactions: WritableSignal<Array<Record<string, unknown>>>;
        schedules: WritableSignal<Array<Record<string, unknown>>>;
        syncStatus: WritableSignal<string>;
        authError: WritableSignal<boolean>;
        hasLocalFallback: WritableSignal<boolean>;
        syncConflicts: WritableSignal<Array<Record<string, unknown>>>;
        mergeCount: WritableSignal<number>;
    };

    let mockSecurityManager: {
        isIdle: WritableSignal<boolean>;
        startMonitoring: ReturnType<typeof vi.fn>;
        resetTimers: ReturnType<typeof vi.fn>;
    };

    let mockSyncService: {
        isSyncing: WritableSignal<boolean>;
        getSyncStatus: ReturnType<typeof vi.fn>;
    };

    let mockStorageService: {
        factoryResetDrive: ReturnType<typeof vi.fn>;
        clearLocalSnapshot: ReturnType<typeof vi.fn>;
        softDeleteAccount: ReturnType<typeof vi.fn>;
        deletePayee: ReturnType<typeof vi.fn>;
        deleteCategory: ReturnType<typeof vi.fn>;
    };

    beforeEach(async () => {
        vi.restoreAllMocks();

        mockStorageService = {
            factoryResetDrive: vi.fn().mockResolvedValue(undefined),
            clearLocalSnapshot: vi.fn().mockResolvedValue(undefined),
            softDeleteAccount: vi.fn(),
            deletePayee: vi.fn(),
            deleteCategory: vi.fn()
        };

        mockAccessToken = signal<string | null>('valid-token-1234');
        mockIsInitialized = signal<boolean>(true);
        mockAccounts = signal<Array<Record<string, unknown>>>([
            { id: 'acc-1', name: 'Checking Account', type: 'Checking', isActive: true },
            { id: 'acc-2', name: 'Old Credit Card', type: 'Credit', isActive: false }
        ]);
        mockPayees = signal<Array<Record<string, unknown>>>([
            { id: 'payee-1', name: 'Central Electric', notes: 'Monthly Utility' }
        ]);
        mockCategories = signal<Array<Record<string, unknown>>>([
            { id: 'cat-1', name: 'Utilities', description: 'Power & Gas', parentId: null }
        ]);

        mockAuthService = {
            accessToken: mockAccessToken,
            currentUser: signal<Record<string, unknown>>({
                uid: 'test-user',
                email: 'dev@pathlogic.io'
            }),
            isLoggedIn: signal<boolean>(true)
        };

        mockLedgerStore = {
            isInitialized: mockIsInitialized,
            initialize: vi.fn().mockResolvedValue(undefined),
            reset: vi.fn(),
            accounts: mockAccounts,
            payees: mockPayees,
            categories: mockCategories,
            transactions: signal<Array<Record<string, unknown>>>([]),
            schedules: signal<Array<Record<string, unknown>>>([]),
            syncStatus: signal<string>('synced'),
            authError: signal<boolean>(false),
            hasLocalFallback: signal<boolean>(true),
            syncConflicts: signal<Array<Record<string, unknown>>>([]),
            mergeCount: signal<number>(0)
        };

        mockSecurityManager = {
            isIdle: signal<boolean>(false),
            startMonitoring: vi.fn(),
            resetTimers: vi.fn()
        };

        mockSyncService = {
            isSyncing: signal<boolean>(false),
            getSyncStatus: vi.fn().mockReturnValue({ lastSyncTime: Date.now() })
        };

        await TestBed.configureTestingModule({
            imports: [DevMaintenanceComponent],
            providers: [
                provideRouter([]),
                { provide: AuthService, useValue: mockAuthService },
                { provide: LedgerStore, useValue: mockLedgerStore },
                { provide: SecurityManagerService, useValue: mockSecurityManager },
                { provide: SyncService, useValue: mockSyncService },
                { provide: DevMaintenanceStorageService, useValue: mockStorageService }
            ]
        }).compileComponents();

        fixture = TestBed.createComponent(DevMaintenanceComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('should create the DevMaintenanceComponent', () => {
        expect(component).toBeTruthy();
        expect(component.activeTab()).toBe('accounts');
        expect(component.isResetting()).toBe(false);
        expect(component.resetSuccess()).toBeNull();
        expect(component.pendingConfirmation()).toBeNull();
    });

    it('should trigger ledgerStore.initialize when entering if store is not initialized', () => {
        mockIsInitialized.set(false);
        const fixtureUninit = TestBed.createComponent(DevMaintenanceComponent);
        fixtureUninit.detectChanges();

        expect(mockLedgerStore.initialize).toHaveBeenCalled();
    });

    it('should open in-app confirmation modal instead of native confirm() and execute factory reset when confirmed', async () => {
        const nativeConfirmSpy = vi.spyOn(window, 'confirm');

        component.handleFactoryReset();
        expect(nativeConfirmSpy).not.toHaveBeenCalled();
        expect(component.pendingConfirmation()?.action).toBe(MaintenanceConfirmAction.FactoryReset);

        await component.confirmPendingAction();
        fixture.detectChanges();

        expect(component.pendingConfirmation()).toBeNull();
        expect(mockStorageService.factoryResetDrive).toHaveBeenCalledWith('valid-token-1234');
        expect(mockStorageService.clearLocalSnapshot).toHaveBeenCalled();
        expect(mockLedgerStore.reset).toHaveBeenCalled();
        expect(component.resetSuccess()).toBe(true);
        expect(component.wasPartial()).toBe(false);
        expect(component.isResetting()).toBe(false);

        expect(fixture.nativeElement.textContent).toContain('Environment wiped successfully');
    });

    it('should perform partial wipe when no access token is available', async () => {
        mockAccessToken.set(null);

        component.handleFactoryReset();
        await component.confirmPendingAction();
        fixture.detectChanges();

        expect(mockStorageService.factoryResetDrive).not.toHaveBeenCalled();
        expect(mockStorageService.clearLocalSnapshot).toHaveBeenCalled();
        expect(mockLedgerStore.reset).toHaveBeenCalled();
        expect(component.resetSuccess()).toBe(true);
        expect(component.wasPartial()).toBe(true);

        expect(fixture.nativeElement.textContent).toContain('Local wipe complete');
        expect(fixture.nativeElement.textContent).toContain(
            'Cloud skip: Auth error or connection lost.'
        );
    });

    it('should perform partial wipe when factoryResetDrive rejects', async () => {
        mockStorageService.factoryResetDrive.mockRejectedValueOnce(
            new Error('Cloud connection failed')
        );

        component.handleFactoryReset();
        await component.confirmPendingAction();
        fixture.detectChanges();

        expect(mockStorageService.factoryResetDrive).toHaveBeenCalled();
        expect(mockStorageService.clearLocalSnapshot).toHaveBeenCalled();
        expect(mockLedgerStore.reset).toHaveBeenCalled();
        expect(component.resetSuccess()).toBe(true);
        expect(component.wasPartial()).toBe(true);
        expect(fixture.nativeElement.textContent).toContain('Local wipe complete');
    });

    it('should handle factory reset error when clearLocalSnapshot fails', async () => {
        mockStorageService.clearLocalSnapshot.mockRejectedValueOnce(new Error('IndexedDB failure'));

        component.handleFactoryReset();
        await component.confirmPendingAction();
        fixture.detectChanges();

        expect(component.resetSuccess()).toBe(false);
        expect(component.isResetting()).toBe(false);
        expect(fixture.nativeElement.textContent).toContain('Reset failed.');
    });

    it('should cancel factory reset when modal is dismissed', () => {
        component.handleFactoryReset();
        expect(component.pendingConfirmation()).not.toBeNull();

        component.cancelPendingAction();

        expect(component.pendingConfirmation()).toBeNull();
        expect(mockStorageService.factoryResetDrive).not.toHaveBeenCalled();
        expect(mockStorageService.clearLocalSnapshot).not.toHaveBeenCalled();
        expect(mockLedgerStore.reset).not.toHaveBeenCalled();
        expect(component.resetSuccess()).toBeNull();
    });

    it('should execute force wipe local data without calling cloud wipe when confirmed', async () => {
        component.handleForceWipeLocal();
        expect(component.pendingConfirmation()?.action).toBe(
            MaintenanceConfirmAction.ForceWipeLocal
        );

        await component.confirmPendingAction();
        fixture.detectChanges();

        expect(mockStorageService.factoryResetDrive).not.toHaveBeenCalled();
        expect(mockStorageService.clearLocalSnapshot).toHaveBeenCalled();
        expect(mockLedgerStore.reset).toHaveBeenCalled();
        expect(component.resetSuccess()).toBe(true);
    });

    it('should cancel force wipe local data when modal is dismissed', () => {
        component.handleForceWipeLocal();
        component.cancelPendingAction();

        expect(mockStorageService.clearLocalSnapshot).not.toHaveBeenCalled();
        expect(mockLedgerStore.reset).not.toHaveBeenCalled();
        expect(component.resetSuccess()).toBeNull();
    });

    it('should handle force wipe local failure gracefully', async () => {
        mockStorageService.clearLocalSnapshot.mockRejectedValueOnce(new Error('Storage locked'));

        component.handleForceWipeLocal();
        await component.confirmPendingAction();
        fixture.detectChanges();

        expect(component.resetSuccess()).toBe(false);
        expect(fixture.nativeElement.textContent).toContain('Reset failed.');
    });

    it('should soft delete account and refresh store when confirmed', async () => {
        component.handleDeleteAccount('acc-1');
        await component.confirmPendingAction();

        expect(mockStorageService.softDeleteAccount).toHaveBeenCalledWith('acc-1');
        expect(mockLedgerStore.initialize).toHaveBeenCalled();
    });

    it('should not soft delete account when confirmation is cancelled', () => {
        component.handleDeleteAccount('acc-1');
        component.cancelPendingAction();

        expect(mockStorageService.softDeleteAccount).not.toHaveBeenCalled();
        expect(mockLedgerStore.initialize).not.toHaveBeenCalled();
    });

    it('should delete payee and refresh store when confirmed', async () => {
        component.handleDeletePayee('payee-1');
        await component.confirmPendingAction();

        expect(mockStorageService.deletePayee).toHaveBeenCalledWith('payee-1');
        expect(mockLedgerStore.initialize).toHaveBeenCalled();
    });

    it('should delete category and refresh store when confirmed', async () => {
        component.handleDeleteCategory('cat-1');
        await component.confirmPendingAction();

        expect(mockStorageService.deleteCategory).toHaveBeenCalledWith('cat-1');
        expect(mockLedgerStore.initialize).toHaveBeenCalled();
    });

    it('should refresh store when refreshStore is called', () => {
        component.refreshStore();
        expect(mockLedgerStore.initialize).toHaveBeenCalledTimes(1);
    });

    it('should switch tabs between accounts, payees, and categories', () => {
        expect(component.activeTab()).toBe('accounts');
        expect(fixture.nativeElement.textContent).toContain('Checking Account');

        component.activeTab.set('payees');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Central Electric');

        component.activeTab.set('categories');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Utilities');

        component.activeTab.set('accounts');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Checking Account');
    });

    it('should display Null Dataset when tables are empty', () => {
        mockAccounts.set([]);
        mockPayees.set([]);
        mockCategories.set([]);
        fixture.detectChanges();

        expect(fixture.nativeElement.textContent).toContain('Null Dataset');

        component.activeTab.set('payees');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Null Dataset');

        component.activeTab.set('categories');
        fixture.detectChanges();
        expect(fixture.nativeElement.textContent).toContain('Null Dataset');
    });
});
