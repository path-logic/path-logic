import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TransactionStatus, type ICategory, type ITransaction } from '@core';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth/auth.service';
import { LedgerStore } from '../../services/ledger-store/ledger.store';
import { SyncService } from '../../services/sync/sync.service';
import { CategoriesPageComponent, CategoryStatusFilter } from './categories-page.component';

describe('CategoriesPageComponent', () => {
    let fixture: ComponentFixture<CategoriesPageComponent>;
    let component: CategoriesPageComponent;

    const initialCategories: Array<ICategory> = [
        {
            id: 'cat-housing',
            parentId: null,
            name: 'Housing',
            description: 'Primary residence expenses',
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        },
        {
            id: 'cat-rent',
            parentId: 'cat-housing',
            name: 'Rent & Mortgage',
            description: 'Monthly housing payment',
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        },
        {
            id: 'cat-legacy',
            parentId: null,
            name: 'Archived Club',
            description: 'Old inactive category',
            isActive: false,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        }
    ];

    const mockCategories = signal<Array<ICategory>>([]);
    const mockTransactions = signal<Array<ITransaction>>([
        {
            id: 'tx-1',
            accountId: 'acc-1',
            payeeId: 'payee-1',
            date: '2026-03-01',
            payee: 'Rocket Mortgage',
            memo: 'Mortgage',
            totalAmount: -240000,
            status: TransactionStatus.Cleared,
            splits: [
                {
                    id: 'split-1',
                    categoryId: 'cat-rent',
                    memo: 'Mortgage',
                    amount: -240000
                }
            ],
            checkNumber: null,
            importHash: 'hash-1',
            createdAt: '2026-03-01T00:00:00Z',
            updatedAt: '2026-03-01T00:00:00Z'
        }
    ]);

    const mockCreateCategory = vi.fn(
        async (name: string, parentId: string | null = null): Promise<ICategory> => {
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
        }
    );

    const mockUpdateCategory = vi.fn(async (updated: ICategory): Promise<void> => {
        mockCategories.update(list => list.map(c => (c.id === updated.id ? updated : c)));
    });

    const mockDeleteCategory = vi.fn(async (categoryId: string): Promise<void> => {
        mockCategories.update(list =>
            list
                .filter(c => c.id !== categoryId)
                .map(c => (c.parentId === categoryId ? { ...c, parentId: null } : c))
        );
    });

    beforeEach(async () => {
        mockCategories.set(initialCategories.map(c => ({ ...c })));
        mockCreateCategory.mockClear();
        mockUpdateCategory.mockClear();
        mockDeleteCategory.mockClear();

        await TestBed.configureTestingModule({
            imports: [CategoriesPageComponent],
            providers: [
                provideRouter([]),
                {
                    provide: LedgerStore,
                    useValue: {
                        categories: mockCategories,
                        transactions: mockTransactions,
                        accounts: signal([]),
                        schedules: signal([]),
                        payees: signal([]),
                        isInitialized: signal(true),
                        isLoading: signal(false),
                        syncStatus: signal('synced'),
                        authError: signal(false),
                        hasLocalFallback: signal(true),
                        syncConflicts: signal([]),
                        mergeCount: signal(0),
                        createCategory: mockCreateCategory,
                        updateCategory: mockUpdateCategory,
                        deleteCategory: mockDeleteCategory
                    }
                },
                {
                    provide: AuthService,
                    useValue: {
                        currentUser: signal({
                            displayName: 'Test User',
                            email: 'test@example.com'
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
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('renders hierarchical parent groups and nested subcategories', () => {
        expect(component).toBeTruthy();
        expect(component.filteredGroups().length).toBe(2);

        const housingGroup = component.filteredGroups().find(g => g.parent.id === 'cat-housing');
        expect(housingGroup?.children.length).toBe(1);
        expect(housingGroup?.children[0]?.name).toBe('Rent & Mortgage');
        expect(housingGroup?.groupUsageCount).toBe(1);
    });

    it('filters categories by search query and active/inactive status', () => {
        component.searchQuery.set('mortgage');
        fixture.detectChanges();
        expect(component.filteredGroups().length).toBe(1);
        expect(component.filteredGroups()[0]?.parent.name).toBe('Housing');

        component.searchQuery.set('');
        component.setStatusFilter(CategoryStatusFilter.Inactive);
        fixture.detectChanges();
        expect(component.filteredGroups().length).toBe(1);
        expect(component.filteredGroups()[0]?.parent.name).toBe('Archived Club');
    });

    it('creates a new subcategory with description via LedgerStore.createCategory and updateCategory', async () => {
        component.openCreateCategory('cat-housing');
        component.formName.set('Home Maintenance');
        component.formDescription.set('Repairs and landscaping');
        component.formIsActive.set(true);
        fixture.detectChanges();

        await component.saveCategory();
        fixture.detectChanges();

        expect(mockCreateCategory).toHaveBeenCalledWith('Home Maintenance', 'cat-housing');
        expect(mockUpdateCategory).toHaveBeenCalledWith(
            expect.objectContaining({
                name: 'Home Maintenance',
                parentId: 'cat-housing',
                description: 'Repairs and landscaping',
                isActive: true
            })
        );
        expect(component.isFormOpen()).toBe(false);
    });

    it('prevents duplicate sibling names within the same parent group', async () => {
        component.openCreateCategory('cat-housing');
        component.formName.set('Rent & Mortgage');
        await component.saveCategory();

        expect(mockCreateCategory).not.toHaveBeenCalled();
        expect(component.formError()).toContain('already exists');
    });

    it('edits an existing category name, parent, description, and active status', async () => {
        const subcat = mockCategories().find(c => c.id === 'cat-rent')!;
        component.openEditCategory(subcat);
        component.formName.set('Mortgage & HOA');
        component.formParentId.set('');
        component.formDescription.set('Updated housing description');
        component.formIsActive.set(false);

        await component.saveCategory();
        fixture.detectChanges();

        expect(mockUpdateCategory).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'cat-rent',
                name: 'Mortgage & HOA',
                parentId: null,
                description: 'Updated housing description',
                isActive: false
            })
        );
    });

    it('deletes a category only after in-app confirmation dialog approval', async () => {
        const housing = mockCategories().find(c => c.id === 'cat-housing')!;
        component.requestDeleteCategory(housing);
        fixture.detectChanges();

        const dialog = fixture.nativeElement.querySelector(
            '[data-testid="delete-category-dialog"]'
        ) as HTMLElement | null;
        expect(dialog).not.toBeNull();
        expect(dialog?.textContent).toContain('Delete "Housing"?');
        expect(dialog?.textContent).toContain('1 subcategory will be promoted');

        await component.confirmDeleteCategory();
        fixture.detectChanges();

        expect(mockDeleteCategory).toHaveBeenCalledWith('cat-housing');
        expect(component.categoryPendingDelete()).toBeNull();
    });
});
