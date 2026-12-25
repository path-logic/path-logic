import {
    ChangeDetectionStrategy,
    Component,
    computed,
    HostListener,
    inject,
    signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import type { ICategory, ITransaction } from '@core';

import { AppShellComponent } from '../../components/layout/app-shell/app-shell.component';
import { SkeletonComponent } from '../../components/ui/skeleton';
import { LedgerStore } from '../../services/ledger-store/ledger.store';

/**
 * Filter modes for category active/inactive lifecycle status.
 */
export enum CategoryStatusFilter {
    All = 'all',
    Active = 'active',
    Inactive = 'inactive'
}

/**
 * Modal mode for creating vs editing a category.
 */
export enum CategoryDialogMode {
    Create = 'create',
    Edit = 'edit'
}

/**
 * Hierarchical view model pairing a top-level parent category with its child subcategories.
 */
export interface ICategoryGroup {
    parent: ICategory;
    children: Array<ICategory>;
    parentUsageCount: number;
    groupUsageCount: number;
}

/**
 * Full CRUD management page for hierarchical transaction categories (parent groups + child subcategories).
 */
@Component({
    selector: 'categories-page',
    standalone: true,
    imports: [FormsModule, AppShellComponent, SkeletonComponent],
    templateUrl: './categories-page.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class CategoriesPageComponent {
    private readonly ledgerStore: LedgerStore = inject(LedgerStore);

    readonly CategoryStatusFilter = CategoryStatusFilter;
    readonly CategoryDialogMode = CategoryDialogMode;

    readonly statusFilterOptions: Array<{ value: CategoryStatusFilter; label: string }> = [
        { value: CategoryStatusFilter.All, label: 'All' },
        { value: CategoryStatusFilter.Active, label: 'Active' },
        { value: CategoryStatusFilter.Inactive, label: 'Inactive' }
    ];

    readonly categories = this.ledgerStore.categories;
    readonly transactions = this.ledgerStore.transactions;

    readonly isLoading = computed(
        (): boolean => !this.ledgerStore.isInitialized() || this.ledgerStore.isLoading()
    );

    // Search, filter & expansion signals
    readonly searchQuery = signal<string>('');
    readonly statusFilter = signal<CategoryStatusFilter>(CategoryStatusFilter.All);
    readonly collapsedParentIds = signal<Set<string>>(new Set<string>());

    // Create / Edit modal state signals
    readonly isFormOpen = signal<boolean>(false);
    readonly dialogMode = signal<CategoryDialogMode>(CategoryDialogMode.Create);
    readonly editingCategory = signal<ICategory | null>(null);
    readonly formName = signal<string>('');
    readonly formParentId = signal<string>('');
    readonly formDescription = signal<string>('');
    readonly formIsActive = signal<boolean>(true);
    readonly formError = signal<string | null>(null);
    readonly isSaving = signal<boolean>(false);

    // In-app delete confirmation modal state signals
    readonly categoryPendingDelete = signal<ICategory | null>(null);
    readonly isDeleting = signal<boolean>(false);

    /**
     * Usage count of splits per categoryId across all active transactions.
     */
    readonly usageCountByCategoryId = computed((): Map<string, number> => {
        const counts: Map<string, number> = new Map<string, number>();
        const txs: Array<ITransaction> = this.transactions();
        for (const tx of txs) {
            for (const split of tx.splits) {
                if (split.categoryId) {
                    counts.set(split.categoryId, (counts.get(split.categoryId) ?? 0) + 1);
                }
            }
        }
        return counts;
    });

    /**
     * All top-level categories eligible to serve as a parent group.
     */
    readonly availableParentCategories = computed((): Array<ICategory> => {
        const all: Array<ICategory> = this.categories();
        const editing: ICategory | null = this.editingCategory();
        const editingHasChildren: boolean = editing
            ? all.some((c: ICategory): boolean => c.parentId === editing.id)
            : false;

        if (editing && editingHasChildren) {
            // A parent group that already owns subcategories stays top-level to keep 2-tier hierarchy clean
            return [];
        }

        return all
            .filter((c: ICategory): boolean => c.parentId === null && c.id !== editing?.id)
            .sort((a: ICategory, b: ICategory): number => a.name.localeCompare(b.name));
    });

    readonly editingHasChildren = computed((): boolean => {
        const editing: ICategory | null = this.editingCategory();
        if (!editing) {
            return false;
        }
        return this.categories().some((c: ICategory): boolean => c.parentId === editing.id);
    });

    /**
     * Number of direct child subcategories owned by the category pending deletion.
     */
    readonly pendingDeleteChildCount = computed((): number => {
        const target: ICategory | null = this.categoryPendingDelete();
        if (!target) {
            return 0;
        }
        return this.categories().filter((c: ICategory): boolean => c.parentId === target.id).length;
    });

    /**
     * Hierarchical groups filtered by search query and active status filter.
     */
    readonly filteredGroups = computed((): Array<ICategoryGroup> => {
        const all: Array<ICategory> = this.categories();
        const query: string = this.searchQuery().trim().toLowerCase();
        const status: CategoryStatusFilter = this.statusFilter();
        const usageMap: Map<string, number> = this.usageCountByCategoryId();

        const byId = new Map<string, ICategory>(
            all.map((c: ICategory): [string, ICategory] => [c.id, c])
        );

        const topLevel: Array<ICategory> = [];
        const childrenByParent: Map<string, Array<ICategory>> = new Map<string, Array<ICategory>>();

        for (const cat of all) {
            if (cat.parentId && byId.has(cat.parentId)) {
                const bucket: Array<ICategory> = childrenByParent.get(cat.parentId) ?? [];
                bucket.push(cat);
                childrenByParent.set(cat.parentId, bucket);
            } else {
                topLevel.push(cat);
            }
        }

        topLevel.sort((a: ICategory, b: ICategory): number => a.name.localeCompare(b.name));

        const matchesStatus = (cat: ICategory): boolean => {
            if (status === CategoryStatusFilter.Active) {
                return cat.isActive;
            }
            if (status === CategoryStatusFilter.Inactive) {
                return !cat.isActive;
            }
            return true;
        };

        const matchesQuery = (cat: ICategory): boolean => {
            if (!query) {
                return true;
            }
            return (
                cat.name.toLowerCase().includes(query) ||
                (cat.description !== null && cat.description.toLowerCase().includes(query))
            );
        };

        const groups: Array<ICategoryGroup> = [];

        for (const parent of topLevel) {
            const rawChildren: Array<ICategory> = (childrenByParent.get(parent.id) ?? []).sort(
                (a: ICategory, b: ICategory): number => a.name.localeCompare(b.name)
            );

            const parentMatchesQuery: boolean = matchesQuery(parent);
            const parentMatchesStatus: boolean = matchesStatus(parent);

            const matchingChildren: Array<ICategory> = rawChildren.filter(
                (child: ICategory): boolean =>
                    matchesStatus(child) && (parentMatchesQuery || matchesQuery(child))
            );

            const includeGroup: boolean =
                (parentMatchesQuery && parentMatchesStatus) || matchingChildren.length > 0;

            if (includeGroup) {
                const parentUsage: number = usageMap.get(parent.id) ?? 0;
                const childrenUsage: number = rawChildren.reduce(
                    (sum: number, child: ICategory): number => sum + (usageMap.get(child.id) ?? 0),
                    0
                );
                groups.push({
                    parent,
                    children: matchingChildren,
                    parentUsageCount: parentUsage,
                    groupUsageCount: parentUsage + childrenUsage
                });
            }
        }

        return groups;
    });

    readonly totalCategoriesCount = computed((): number => this.categories().length);

    readonly activeCategoriesCount = computed(
        (): number => this.categories().filter((c: ICategory): boolean => c.isActive).length
    );

    isGroupExpanded(parentId: string): boolean {
        if (this.searchQuery().trim().length > 0) {
            return true;
        }
        return !this.collapsedParentIds().has(parentId);
    }

    toggleGroup(parentId: string): void {
        this.collapsedParentIds.update((prev: Set<string>): Set<string> => {
            const next: Set<string> = new Set<string>(prev);
            if (next.has(parentId)) {
                next.delete(parentId);
            } else {
                next.add(parentId);
            }
            return next;
        });
    }

    expandAll(): void {
        this.collapsedParentIds.set(new Set<string>());
    }

    collapseAll(): void {
        const allParentIds: Array<string> = this.filteredGroups().map(
            (g: ICategoryGroup): string => g.parent.id
        );
        this.collapsedParentIds.set(new Set<string>(allParentIds));
    }

    setStatusFilter(filter: CategoryStatusFilter): void {
        this.statusFilter.set(filter);
    }

    getUsageCount(categoryId: string): number {
        return this.usageCountByCategoryId().get(categoryId) ?? 0;
    }

    openCreateCategory(defaultParentId: string | null = null): void {
        this.dialogMode.set(CategoryDialogMode.Create);
        this.editingCategory.set(null);
        this.formName.set('');
        this.formParentId.set(defaultParentId ?? '');
        this.formDescription.set('');
        this.formIsActive.set(true);
        this.formError.set(null);
        this.isFormOpen.set(true);
    }

    openEditCategory(category: ICategory): void {
        this.dialogMode.set(CategoryDialogMode.Edit);
        this.editingCategory.set(category);
        this.formName.set(category.name);
        this.formParentId.set(category.parentId ?? '');
        this.formDescription.set(category.description ?? '');
        this.formIsActive.set(category.isActive);
        this.formError.set(null);
        this.isFormOpen.set(true);
    }

    closeFormModal(): void {
        if (this.isSaving()) {
            return;
        }
        this.isFormOpen.set(false);
        this.editingCategory.set(null);
        this.formError.set(null);
    }

    async saveCategory(): Promise<void> {
        const trimmedName: string = this.formName().trim();
        if (!trimmedName) {
            this.formError.set('Category name is required.');
            return;
        }

        const resolvedParentId: string | null =
            this.formParentId().trim().length > 0 ? this.formParentId().trim() : null;
        const trimmedDescription: string | null =
            this.formDescription().trim().length > 0 ? this.formDescription().trim() : null;
        const isActiveVal: boolean = this.formIsActive();
        const editing: ICategory | null = this.editingCategory();

        // Guard against duplicate sibling names under the same parent
        const duplicateSibling: ICategory | undefined = this.categories().find(
            (cat: ICategory): boolean =>
                cat.id !== editing?.id &&
                cat.parentId === resolvedParentId &&
                cat.name.trim().toLowerCase() === trimmedName.toLowerCase()
        );
        if (duplicateSibling) {
            this.formError.set(`A category named "${trimmedName}" already exists in this group.`);
            return;
        }

        this.isSaving.set(true);
        this.formError.set(null);

        try {
            if (this.dialogMode() === CategoryDialogMode.Create) {
                const created: ICategory = await this.ledgerStore.createCategory(
                    trimmedName,
                    resolvedParentId
                );
                if (trimmedDescription !== null || !isActiveVal) {
                    await this.ledgerStore.updateCategory({
                        ...created,
                        description: trimmedDescription,
                        isActive: isActiveVal,
                        updatedAt: new Date().toISOString()
                    });
                }
            } else if (editing) {
                await this.ledgerStore.updateCategory({
                    ...editing,
                    name: trimmedName,
                    parentId: this.editingHasChildren() ? null : resolvedParentId,
                    description: trimmedDescription,
                    isActive: isActiveVal,
                    updatedAt: new Date().toISOString()
                });
            }

            if (resolvedParentId) {
                // Ensure parent group is expanded so newly added/moved subcategory is visible
                this.collapsedParentIds.update((prev: Set<string>): Set<string> => {
                    const next: Set<string> = new Set<string>(prev);
                    next.delete(resolvedParentId);
                    return next;
                });
            }

            this.isFormOpen.set(false);
            this.editingCategory.set(null);
        } catch (error: unknown) {
            this.formError.set(error instanceof Error ? error.message : 'Failed to save category.');
        } finally {
            this.isSaving.set(false);
        }
    }

    async toggleCategoryActive(category: ICategory): Promise<void> {
        await this.ledgerStore.updateCategory({
            ...category,
            isActive: !category.isActive,
            updatedAt: new Date().toISOString()
        });
    }

    requestDeleteCategory(category: ICategory): void {
        this.categoryPendingDelete.set(category);
    }

    cancelDeleteCategory(): void {
        if (this.isDeleting()) {
            return;
        }
        this.categoryPendingDelete.set(null);
    }

    async confirmDeleteCategory(): Promise<void> {
        const target: ICategory | null = this.categoryPendingDelete();
        if (!target) {
            return;
        }

        this.isDeleting.set(true);
        try {
            await this.ledgerStore.deleteCategory(target.id);
            this.categoryPendingDelete.set(null);
        } finally {
            this.isDeleting.set(false);
        }
    }

    @HostListener('document:keydown.escape')
    onEscapeKey(): void {
        if (this.categoryPendingDelete()) {
            this.cancelDeleteCategory();
            return;
        }
        if (this.isFormOpen()) {
            this.closeFormModal();
        }
    }
}
