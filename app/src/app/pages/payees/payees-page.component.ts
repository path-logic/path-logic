import { CommonModule } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { type IAccount, type ICategory, type IPayee, type ITransaction, Money } from '@core';

import { AppShellComponent } from '../../components/layout/app-shell/app-shell.component';
import { PayeeEditDialogComponent } from '../../components/payees/payee-edit-dialog/payee-edit-dialog.component';
import { PayeeMergeDialogComponent } from '../../components/payees/payee-merge-dialog/payee-merge-dialog.component';
import { SkeletonComponent } from '../../components/ui/skeleton';
import { deletePayee, getAllPayees, getDb } from '../../lib/storage/SQLiteAdapter';
import { LocalDatePipe } from '../../pipes/local-date.pipe';
import { LedgerStore } from '../../services/ledger-store/ledger.store';

/**
 * Page for managing the Payee directory.
 * Provides search, filtering, add, edit, and merge capabilities for each payee.
 */
@Component({
    selector: 'payees-page',
    standalone: true,
    imports: [
        CommonModule,
        FormsModule,
        RouterLink,
        LocalDatePipe,
        AppShellComponent,
        PayeeEditDialogComponent,
        PayeeMergeDialogComponent,
        SkeletonComponent
    ],
    templateUrl: './payees-page.component.html',
    styleUrls: ['./payees-page.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class PayeesPageComponent {
    private readonly ledgerStore = inject(LedgerStore);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);

    readonly isLoading = computed(
        () => !this.ledgerStore.isInitialized() || this.ledgerStore.isLoading()
    );

    // State
    readonly expandedId = signal<string | null>(null);
    readonly searchQuery = signal<string>('');

    // Viewport State
    readonly isMediumOrLarge = signal<boolean>(
        typeof window !== 'undefined' ? window.innerWidth >= 768 : true
    );

    // Edit Dialog state
    readonly isDialogOpen = signal<boolean>(false);
    readonly selectedPayee = signal<IPayee | null>(null);

    // Merge Dialog state
    readonly isMergeDialogOpen = signal<boolean>(false);
    readonly preselectedMergeSourceId = signal<string | null>(null);

    // Transaction History & Delete Confirmation state
    readonly historyPayee = signal<IPayee | null>(null);
    readonly pendingDeletePayee = signal<IPayee | null>(null);
    readonly isDeleteConfirmOpen = signal<boolean>(false);

    // Store Signals
    readonly payees = this.ledgerStore.payees;

    private readonly safeCategories = computed<Array<ICategory>>(() =>
        typeof this.ledgerStore.categories === 'function' ? this.ledgerStore.categories() : []
    );

    private readonly safeAccounts = computed<Array<IAccount>>(() =>
        typeof this.ledgerStore.accounts === 'function' ? this.ledgerStore.accounts() : []
    );

    private readonly safeTransactions = computed<Array<ITransaction>>(() =>
        typeof this.ledgerStore.transactions === 'function' ? this.ledgerStore.transactions() : []
    );

    private readonly categoryNameById = computed<Map<string, string>>(
        () => new Map(this.safeCategories().map(c => [c.id, c.name]))
    );

    private readonly accountNameById = computed<Map<string, string>>(
        () => new Map(this.safeAccounts().map(a => [a.id, a.name]))
    );

    readonly payeeTransactions = computed<Array<ITransaction>>(() => {
        const target = this.historyPayee();
        if (!target) return [];
        const normalizedName = target.name.trim().toLowerCase();
        return this.safeTransactions()
            .filter(
                tx => tx.payeeId === target.id || tx.payee.trim().toLowerCase() === normalizedName
            )
            .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    });

    constructor() {
        if (typeof window !== 'undefined') {
            const updateViewport = (): void => {
                this.isMediumOrLarge.set(window.innerWidth >= 768);
            };
            window.addEventListener('resize', updateViewport, { passive: true });
            this.destroyRef.onDestroy(() => {
                window.removeEventListener('resize', updateViewport);
            });
        }
    }

    getCategoryName(categoryId: string | null | undefined): string | null {
        if (!categoryId) return null;
        return this.categoryNameById().get(categoryId) ?? categoryId;
    }

    getAccountName(accountId: string | null | undefined): string {
        if (!accountId) return 'Account';
        return this.accountNameById().get(accountId) ?? 'Account';
    }

    formatCurrency(amountCents: number): string {
        return Money.formatCurrency(amountCents);
    }

    getSanitizedWebsiteUrl(rawWebsite: string | null | undefined): string | null {
        if (!rawWebsite) return null;
        const trimmed = rawWebsite.trim();
        if (!trimmed) return null;

        try {
            const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed);
            const candidate = hasScheme ? trimmed : `https://${trimmed}`;
            const parsed = new URL(candidate);
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
                return null;
            }
            if (!parsed.hostname || !parsed.hostname.includes('.')) {
                return null;
            }
            parsed.protocol = 'https:';
            return parsed.href;
        } catch {
            return null;
        }
    }

    openTransactionHistory(payee: IPayee): void {
        this.historyPayee.set(payee);
    }

    closeTransactionHistory(): void {
        this.historyPayee.set(null);
    }

    requestDeletePayee(payee: IPayee, event?: Event): void {
        event?.stopPropagation();
        this.pendingDeletePayee.set(payee);
        this.isDeleteConfirmOpen.set(true);
    }

    cancelDeletePayee(): void {
        this.isDeleteConfirmOpen.set(false);
        this.pendingDeletePayee.set(null);
    }

    async confirmDeletePayee(): Promise<void> {
        const target = this.pendingDeletePayee();
        if (!target) return;

        const storeWithDelete = this.ledgerStore as unknown as {
            deletePayee?: (id: string) => Promise<void> | void;
            commitToLocal?: () => Promise<void>;
            isDirty?: { set: (val: boolean) => void };
        };

        if (typeof storeWithDelete.deletePayee === 'function') {
            await storeWithDelete.deletePayee(target.id);
        } else {
            if (getDb() !== null) {
                deletePayee(target.id);
                this.ledgerStore.payees.set(getAllPayees());
            } else {
                this.ledgerStore.payees.update(list => list.filter(p => p.id !== target.id));
            }
            if (typeof storeWithDelete.commitToLocal === 'function') {
                await storeWithDelete.commitToLocal();
            }
            storeWithDelete.isDirty?.set(true);
        }

        if (this.expandedId() === target.id) {
            this.expandedId.set(null);
        }
        if (this.historyPayee()?.id === target.id) {
            this.historyPayee.set(null);
        }
        this.isDeleteConfirmOpen.set(false);
        this.pendingDeletePayee.set(null);
    }

    // Computed
    readonly filteredPayees = computed(() => {
        const query = this.searchQuery().toLowerCase().trim();
        const allPayees = this.payees();

        if (!query) return allPayees;

        return allPayees.filter(
            p =>
                p.name.toLowerCase().includes(query) ||
                (p.city && p.city.toLowerCase().includes(query)) ||
                (p.notes && p.notes.toLowerCase().includes(query))
        );
    });

    toggleExpand(payeeId: string): void {
        this.expandedId.update(id => (id === payeeId ? null : payeeId));
    }

    openAddPayee(): void {
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            void this.router.navigate(['/payees/new']);
        } else {
            this.selectedPayee.set(null);
            this.isDialogOpen.set(true);
        }
    }

    openEditPayee(payee: IPayee): void {
        if (typeof window !== 'undefined' && window.innerWidth < 1024) {
            void this.router.navigate(['/payees', payee.id, 'edit']);
        } else {
            this.selectedPayee.set(payee);
            this.isDialogOpen.set(true);
        }
    }

    openMergePayees(sourceId?: string): void {
        if (typeof window !== 'undefined' && window.innerWidth < 768) {
            return;
        }
        this.preselectedMergeSourceId.set(sourceId ?? null);
        this.isMergeDialogOpen.set(true);
    }

    handlePayeeSaved(_payee: IPayee): void {
        this.expandedId.set(null);
    }

    handlePayeesMerged(): void {
        this.expandedId.set(null);
    }
}
