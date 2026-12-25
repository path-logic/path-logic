import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ICategory } from '@core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth/auth.service';
import { LedgerStore } from '../../services/ledger-store/ledger.store';
import { SyncService } from '../../services/sync/sync.service';
import { CategoriesPageComponent } from './categories-page.component';
import {
    CreateCategoryInteraction,
    Default,
    DeleteCategoryConfirmation,
    EmptyState,
    mockStoryCategories
} from './categories-page.component.stories';

describe('CategoriesPageComponent (Storybook Interaction Spec Wrapper)', () => {
    let fixture: ComponentFixture<CategoriesPageComponent>;
    let detectChangesInterval: ReturnType<typeof setInterval>;

    const mockCategories = signal<Array<ICategory>>([]);

    const mockLedgerStore = {
        categories: mockCategories,
        transactions: signal([]),
        schedules: signal([]),
        recurringSchedules: signal([]),
        accounts: signal([]),
        payees: signal([]),
        isInitialized: signal(true),
        isLoading: signal(false),
        syncStatus: signal('synced'),
        authError: signal(false),
        hasLocalFallback: signal(true),
        syncConflicts: signal([]),
        mergeCount: signal(0),
        createCategory: vi.fn(async (name: string, parentId: string | null = null) => {
            const created: ICategory = {
                id: `cat-${Date.now()}`,
                parentId,
                name,
                description: null,
                isActive: true,
                createdAt: '2026-03-10T00:00:00Z',
                updatedAt: '2026-03-10T00:00:00Z'
            };
            mockCategories.update(list => [...list, created]);
            return created;
        }),
        updateCategory: vi.fn(async (cat: ICategory) => {
            mockCategories.update(list => list.map(c => (c.id === cat.id ? cat : c)));
        }),
        deleteCategory: vi.fn(async (categoryId: string) => {
            mockCategories.update(list => list.filter(c => c.id !== categoryId));
        })
    };

    beforeEach(async () => {
        mockCategories.set(mockStoryCategories.map(c => ({ ...c })));
        vi.clearAllMocks();

        await TestBed.configureTestingModule({
            imports: [CategoriesPageComponent],
            providers: [
                provideRouter([]),
                { provide: LedgerStore, useValue: mockLedgerStore },
                {
                    provide: AuthService,
                    useValue: {
                        currentUser: signal({
                            displayName: 'Alex Morgan',
                            email: 'alex.morgan@pathlogic.io',
                            photoURL: null
                        }),
                        accessToken: signal('valid-token')
                    }
                },
                {
                    provide: SyncService,
                    useValue: {
                        isSyncing: signal(false),
                        getSyncStatus: () => ({ lastSyncTime: Date.now() })
                    }
                }
            ]
        }).compileComponents();

        fixture = TestBed.createComponent(CategoriesPageComponent);
        fixture.detectChanges();

        detectChangesInterval = setInterval(() => {
            try {
                fixture.detectChanges();
            } catch {
                // Ignore destroyed fixture
            }
        }, 40);
    });

    afterEach(() => {
        clearInterval(detectChangesInterval);
    });

    it('executes Default story interaction test', async () => {
        await Default.play?.({ canvasElement: fixture.nativeElement } as any);
        expect(fixture.nativeElement.textContent).toContain('Housing');
        expect(fixture.nativeElement.textContent).toContain('Food & Dining');
    });

    it('executes CreateCategoryInteraction story interaction test', async () => {
        await CreateCategoryInteraction.play?.({ canvasElement: fixture.nativeElement } as any);
        fixture.detectChanges();
        expect(mockLedgerStore.createCategory).toHaveBeenCalledWith('Subscriptions', null);
        expect(fixture.nativeElement.textContent).toContain('Subscriptions');
    });

    it('executes DeleteCategoryConfirmation story interaction test', async () => {
        await DeleteCategoryConfirmation.play?.({ canvasElement: fixture.nativeElement } as any);
        fixture.detectChanges();
        expect(mockLedgerStore.deleteCategory).toHaveBeenCalledWith('cat-archived');
    });

    it('executes EmptyState story interaction test', async () => {
        mockCategories.set([]);
        fixture.detectChanges();

        await EmptyState.play?.({ canvasElement: fixture.nativeElement } as any);
        expect(fixture.nativeElement.textContent).toContain('No categories configured yet.');
    });
});
