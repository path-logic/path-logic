import { CommonModule } from '@angular/common';
import type { ElementRef, OnDestroy, OnInit, TemplateRef } from '@angular/core';
import {
    ChangeDetectionStrategy,
    Component,
    HostListener,
    computed,
    effect,
    inject,
    input,
    signal,
    untracked,
    viewChild
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import type { IPayee, ISODateString, ITransaction } from '@core';
import {
    AccountType,
    KnownCategory,
    Money,
    TransactionStatus,
    TypeGuards,
    resolveImportTransactionStatus
} from '@core';
import { MessageService } from 'primeng/api';
import { ToastModule } from 'primeng/toast';

import type { IAccount } from '@core';
import { AiAutoCategorizeService } from '../../../services/ai-auto-categorize/ai-auto-categorize.service';
import { AccountAugmentationService } from '../../../services/import-export/account-augmentation.service';
import { ImportOrchestrationService } from '../../../services/import/import-orchestration.service';
import type { ReconciliationDecision } from '../../../services/import/import.types';
import { LedgerStore } from '../../../services/ledger-store/ledger.store';
import { PostHogService } from '../../../services/posthog/posthog.service';
import { SidebarContextService } from '../../../services/sidebar-context/sidebar-context.service';
import { UserSettingsStore } from '../../../services/user-settings-store/user-settings.store';
import { NewAccountDialogComponent } from '../../onboarding/new-account-dialog/new-account-dialog.component';
import { SyncIndicatorComponent } from '../../sync/sync-indicator/sync-indicator.component';
import { AccountAugmentationBannerComponent } from '../account-augmentation-banner/account-augmentation-banner.component';
import { AccountDropdownComponent } from '../account-dropdown/account-dropdown.component';
import { AiMatchingBannerComponent } from '../ai-matching-banner/ai-matching-banner.component';
import { CategoryMappingDialogComponent } from '../category-mapping-dialog/category-mapping-dialog.component';
import { ExpressImportDialogComponent } from '../express-import-dialog/express-import-dialog.component';
import { ImportProgressOverlayComponent } from '../import-progress-overlay/import-progress-overlay.component';
import { MobileTransactionEntrySheetComponent } from '../mobile-transaction-entry-sheet/mobile-transaction-entry-sheet.component';
import { ReconciliationDialogComponent } from '../reconciliation-dialog/reconciliation-dialog.component';
import { TransactionEntryFormComponent } from '../transaction-entry-form/transaction-entry-form.component';
import { TransactionTableComponent } from '../transaction-table/transaction-table.component';

@Component({
    selector: 'account-ledger',
    standalone: true,
    imports: [
        CommonModule,
        FormsModule,
        RouterLink,
        ToastModule,
        AccountDropdownComponent,
        TransactionTableComponent,
        TransactionEntryFormComponent,
        MobileTransactionEntrySheetComponent,
        SyncIndicatorComponent,
        ReconciliationDialogComponent,
        ExpressImportDialogComponent,
        ImportProgressOverlayComponent,
        CategoryMappingDialogComponent,
        AiMatchingBannerComponent,
        AccountAugmentationBannerComponent,
        NewAccountDialogComponent
    ],
    providers: [MessageService],
    templateUrl: './account-ledger.component.html',
    styleUrls: ['./account-ledger.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class AccountLedgerComponent implements OnInit, OnDestroy {
    private readonly ledgerStore = inject(LedgerStore);
    private readonly posthogService = inject(PostHogService);
    readonly importService = inject(ImportOrchestrationService);
    readonly aiCategorizeService = inject(AiAutoCategorizeService);
    private readonly augmentationService = inject(AccountAugmentationService, { optional: true });
    private readonly messageService = inject(MessageService);
    private readonly sidebarContext = inject(SidebarContextService);
    private readonly userSettingsStore = inject(UserSettingsStore);

    // Inputs
    readonly initialAccountId = input<string | null>(null);

    // State
    readonly activeAccountId = signal<string | null>(null);
    readonly isCurrentAccountPrimary = computed(() => {
        const active = this.activeAccountId();
        const primary = this.userSettingsStore.primaryAccountId();
        return !!active && active === primary;
    });
    readonly statusFilter = signal<'all' | 'cleared' | 'pending'>('all');
    readonly getAccountBalanceBound = (id: string): number => this.getAccountBalance(id);

    async toggleActiveAccountPrimary(): Promise<void> {
        const active = this.activeAccountId();
        if (!active) return;
        if (this.isCurrentAccountPrimary()) {
            await this.userSettingsStore.setPrimaryAccountId(null);
        } else {
            await this.userSettingsStore.setPrimaryAccountId(active);
        }
    }

    // Mobile Entry Sheet & Edit State
    readonly isMobileEntrySheetOpen = signal<boolean>(false);
    readonly editingTransaction = signal<ITransaction | null>(null);

    // New Account Dialog
    readonly isAddDialogOpen = signal<boolean>(false);

    // Reconciliation Dialog
    readonly reconciliationOpen = signal<boolean>(false);
    readonly expressImportOpen = signal<boolean>(false);

    // Drag-and-drop state
    readonly isDragOver = signal<boolean>(false);

    // File input ref
    readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

    // Sidebar tools template
    readonly sidebarTools = viewChild<TemplateRef<unknown>>('sidebarTools');

    // Computed from store
    readonly accounts = this.ledgerStore.accounts;
    readonly transactions = this.ledgerStore.transactions;
    readonly isLoading = computed(
        () =>
            !this.ledgerStore.isInitialized() ||
            (this.ledgerStore.isLoading ? this.ledgerStore.isLoading() : false)
    );

    readonly filteredTransactions = computed(() => {
        const accId = this.activeAccountId();
        const allTxs = this.transactions();
        const filter = this.statusFilter();
        let txs = accId ? allTxs.filter(tx => tx.accountId === accId) : allTxs;
        if (filter === 'cleared') {
            txs = txs.filter(
                tx =>
                    tx.status === TransactionStatus.Cleared ||
                    tx.status === TransactionStatus.Reconciled
            );
        } else if (filter === 'pending') {
            txs = txs.filter(tx => tx.status === TransactionStatus.Pending);
        }
        return txs;
    });

    readonly activeAccount = computed(() => {
        const accs = this.accounts();
        const id = this.activeAccountId();
        if (!id && accs.length > 0) return accs[0];
        return accs.find(a => a.id === id) ?? null;
    });

    readonly activeAccountOpeningBalance = computed<number>(() => {
        const acc = this.activeAccount();
        if (!acc) return 0;
        if (acc.openingBalance !== undefined) return acc.openingBalance;
        const hasTxs = this.transactions().some(tx => tx.accountId === acc.id);
        return !hasTxs && acc.clearedBalance !== 0 ? acc.clearedBalance : 0;
    });

    readonly clearedBalance = computed(() => {
        const accId = this.activeAccount()?.id ?? this.activeAccountId();
        const allTxs = this.transactions();
        const acctTxs = accId ? allTxs.filter(tx => tx.accountId === accId) : allTxs;
        const clearedTxSum = acctTxs
            .filter(
                tx =>
                    tx.status === TransactionStatus.Cleared ||
                    tx.status === TransactionStatus.Reconciled
            )
            .reduce((sum, tx) => sum + tx.totalAmount, 0);
        return this.activeAccountOpeningBalance() + clearedTxSum;
    });

    readonly formattedHeaderClearedBalance = computed<string>(() => {
        const bal = this.clearedBalance();
        const acc = this.activeAccount();
        if (acc && TypeGuards.isLoanAccount(acc.type) && bal <= 0) {
            return Money.formatCurrency(Math.abs(bal));
        }
        return Money.formatCurrency(bal);
    });

    readonly pendingBalance = computed(() => {
        const accId = this.activeAccount()?.id ?? this.activeAccountId();
        const allTxs = this.transactions();
        const acctTxs = accId ? allTxs.filter(tx => tx.accountId === accId) : allTxs;
        return acctTxs
            .filter(tx => tx.status === TransactionStatus.Pending)
            .reduce((sum, tx) => sum + tx.totalAmount, 0);
    });

    readonly hasUncategorizedTransactions = computed(() => {
        return this.filteredTransactions().some(tx =>
            tx.splits.some(s => !s.categoryId || s.categoryId === KnownCategory.Uncategorized)
        );
    });

    autoCategorizeActiveAccount(): void {
        const txs = this.filteredTransactions().filter(tx =>
            tx.splits.some(s => !s.categoryId || s.categoryId === KnownCategory.Uncategorized)
        );
        if (txs.length > 0) {
            void this.aiCategorizeService.startBackgroundCategorization(txs);
        }
    }

    readonly canReconcile = computed(() => this.importMatches().length > 0);

    readonly pendingCrossAccountCount = computed<number>(() => {
        return this.augmentationService
            ? this.augmentationService.getAllPendingOpportunities().length
            : 0;
    });

    openReconciliation(): void {
        if (!this.canReconcile()) {
            return;
        }
        this.reconciliationOpen.set(true);
    }

    openCrossAccountReconciliation(): void {
        this.augmentationService?.openWorkspaceReconciliationWizard(this.activeAccountId());
    }

    openNewTransactionMobile(): void {
        this.editingTransaction.set(null);
        this.isMobileEntrySheetOpen.set(true);
    }

    openEditTransactionMobile(tx: ITransaction): void {
        this.editingTransaction.set(tx);
        this.isMobileEntrySheetOpen.set(true);
    }

    setStatusFilter(filter: 'all' | 'cleared' | 'pending'): void {
        this.statusFilter.set(filter);
    }

    /** Convenience alias so the template can read import progress reactively. */
    readonly importProgress = this.importService.progress;
    readonly importMatches = this.importService.matches;
    readonly importStats = this.importService.stats;

    // Viewport State
    readonly isMediumOrLarge = signal<boolean>(
        typeof window !== 'undefined' ? window.innerWidth >= 768 : true
    );
    private readonly handleWindowResize = (): void => {
        if (typeof window !== 'undefined') {
            this.isMediumOrLarge.set(window.innerWidth >= 768);
        }
    };

    // ── Lifecycle ─────────────────────────────────────────────────────────────

    constructor() {
        if (typeof window !== 'undefined') {
            window.addEventListener('resize', this.handleWindowResize, { passive: true });
        }

        // Open the appropriate dialog when import finishes
        effect(() => {
            const stage = this.importService.progress().stage;
            if (stage === 'done') {
                untracked(() => {
                    const matches = this.importService.matches();
                    const stats = this.importService.stats();
                    const isExpress = matches.length >= 100 && stats?.fuzzyCount === 0;

                    if (isExpress) {
                        this.expressImportOpen.set(true);
                    } else {
                        this.reconciliationOpen.set(true);
                    }

                    this.posthogService.posthog.capture('qif_import_parsed', {
                        match_count: matches.length,
                        account_id: this.activeAccountId()
                    });
                });
            }
        });

        // Register dynamic sidebar tools when template is available
        effect(() => {
            const tools = this.sidebarTools();
            if (tools) {
                this.sidebarContext.setContext(tools);
            }
        });

        // Reactively sync activeAccountId when initialAccountId input changes (e.g. from breadcrumbs)
        effect(() => {
            const id = this.initialAccountId();
            if (id) {
                this.activeAccountId.set(id);
            }
        });

        // Ensure AI cross-account augmentation opportunities are evaluated when ledger loads
        effect(() => {
            const accs = this.accounts();
            const txs = this.transactions();
            if (
                this.augmentationService &&
                accs.length > 0 &&
                !this.augmentationService.intelligenceReport()
            ) {
                untracked(() => {
                    this.augmentationService?.analyzeLedgerAccounts(accs, txs, false);
                });
            }
        });
    }

    ngOnInit(): void {
        this.activeAccountId.set(this.initialAccountId());
    }

    ngOnDestroy(): void {
        if (typeof window !== 'undefined') {
            window.removeEventListener('resize', this.handleWindowResize);
        }
        this.sidebarContext.clearContext();
        this.importService.reset();
    }

    handleAccountCreated(account: IAccount): void {
        this.ledgerStore.addAccount(account);
    }

    // ── Drag and Drop ─────────────────────────────────────────────────────────

    @HostListener('dragover', ['$event'])
    onDragOver(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        const hasFiles = event.dataTransfer?.types.includes('Files') ?? false;
        if (hasFiles) this.isDragOver.set(true);
    }

    @HostListener('dragleave', ['$event'])
    onDragLeave(event: DragEvent): void {
        // Only clear if leaving the host element (not a child)
        const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const outside =
            event.clientX < rect.left ||
            event.clientX > rect.right ||
            event.clientY < rect.top ||
            event.clientY > rect.bottom;
        if (outside) this.isDragOver.set(false);
    }

    @HostListener('drop', ['$event'])
    onDrop(event: DragEvent): void {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver.set(false);

        const file = event.dataTransfer?.files[0];
        if (file && this.isQifFile(file)) {
            this.startImport(file);
        }
    }

    // ── Import actions ────────────────────────────────────────────────────────

    triggerImport(): void {
        this.fileInput()?.nativeElement.click();
    }

    onFileSelected(event: Event): void {
        const input = event.target as HTMLInputElement;
        const file = input.files?.[0];
        if (!file) return;
        input.value = ''; // reset so same file can be re-selected
        this.startImport(file);
    }

    private startImport(file: File): void {
        const accountId = this.activeAccountId() ?? 'default';
        this.importService.startImport(file, accountId);
    }

    private isQifFile(file: File): boolean {
        return (
            file.name.toLowerCase().endsWith('.qif') ||
            file.name.toLowerCase().endsWith('.csv') ||
            file.type === 'application/qif' ||
            file.type === 'text/plain'
        );
    }

    // ── Reconciliation commit ─────────────────────────────────────────────────

    async handleReconciliationConfirmed(event: {
        decisions: Record<number, ReconciliationDecision>;
        payeeOverrides?: Record<number, string>;
        categoryOverrides?: Record<number, string>;
        matchOverrides?: Record<number, string>;
        done: () => void;
    }): Promise<void> {
        const {
            decisions,
            payeeOverrides = {},
            categoryOverrides = {},
            matchOverrides = {},
            done
        } = event;
        const matches = this.importService.matches();
        const accountId = this.activeAccountId() ?? 'default';
        const now = new Date().toISOString() as ISODateString;

        const txsToImport: Array<ITransaction> = [];
        const txsToUpdate: Array<ITransaction> = [];
        const newPayees = new Map<string, IPayee>();
        const currentPayees = new Map(this.ledgerStore.payees().map(p => [p.name, p]));

        let matchedCount = 0;
        let ignoredCount = 0;

        for (const [idxStr, decision] of Object.entries(decisions)) {
            const idx = parseInt(idxStr, 10);
            const match = matches[idx];
            if (!match) continue;

            if (decision === 'import') {
                const parsed = match.parsedTx;
                const overriddenPayeeName = payeeOverrides[idx] || parsed.payee;

                let payee = currentPayees.get(overriddenPayeeName);
                if (!payee && newPayees.has(overriddenPayeeName)) {
                    payee = newPayees.get(overriddenPayeeName);
                }
                if (!payee) {
                    payee = {
                        id: `payee-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
                        name: overriddenPayeeName,
                        address: null,
                        city: null,
                        state: null,
                        zipCode: null,
                        latitude: null,
                        longitude: null,
                        website: null,
                        phone: null,
                        notes: null,
                        defaultCategoryId: null,
                        createdAt: now,
                        updatedAt: now
                    };
                    newPayees.set(overriddenPayeeName, payee);
                }

                txsToImport.push({
                    id: `tx-import-${Date.now()}-${idx}`,
                    accountId,
                    payeeId: payee.id,
                    date: parsed.date,
                    payee: overriddenPayeeName,
                    memo: parsed.memo,
                    totalAmount: parsed.amount,
                    status: resolveImportTransactionStatus(parsed),
                    checkNumber: parsed.checkNumber,
                    importHash: parsed.importHash,
                    splits:
                        parsed.splits && parsed.splits.length > 0
                            ? parsed.splits.map((s, sIdx) => ({
                                  id: `split-import-${Date.now()}-${idx}-${sIdx}`,
                                  amount: s.amount,
                                  memo: s.memo || '',
                                  categoryId:
                                      categoryOverrides[idx] ||
                                      this.mapQifCategory(s.category ?? undefined)
                              }))
                            : [
                                  {
                                      id: `split-import-${Date.now()}-${idx}`,
                                      amount: parsed.amount,
                                      memo: parsed.memo,
                                      categoryId:
                                          categoryOverrides[idx] ||
                                          this.mapQifCategory(parsed.category ?? undefined)
                                  }
                              ],
                    createdAt: now,
                    updatedAt: now
                });
            } else if (decision === 'match') {
                const targetMatchId = matchOverrides[idx] || match.existingTxId;
                if (targetMatchId) {
                    const existingTx = this.transactions().find(t => t.id === targetMatchId);
                    if (existingTx) {
                        txsToUpdate.push({
                            ...existingTx,
                            status: TransactionStatus.Cleared,
                            updatedAt: now
                        });
                        matchedCount++;
                    }
                }
            } else {
                ignoredCount++;
            }
        }

        if (newPayees.size > 0 || txsToImport.length > 0 || txsToUpdate.length > 0) {
            await this.ledgerStore.applyReconciliationBatch(
                Array.from(newPayees.values()),
                txsToImport,
                txsToUpdate
            );
        }

        // Show completion toast
        this.messageService.add({
            severity: 'success',
            summary: 'Import Complete',
            detail: [
                txsToImport.length > 0 ? `${txsToImport.length.toLocaleString()} added` : '',
                matchedCount > 0 ? `${matchedCount} matched` : '',
                ignoredCount > 0 ? `${ignoredCount} skipped` : ''
            ]
                .filter(Boolean)
                .join(' · '),
            life: 5000
        });

        this.posthogService.posthog.capture('qif_import_completed', {
            imported_count: txsToImport.length,
            matched_count: matchedCount,
            ignored_count: ignoredCount
        });

        this.importService.reset();
        done();
    }

    handleReviewFirst(): void {
        this.expressImportOpen.set(false);
        this.reconciliationOpen.set(true);
    }

    handleImportCancelled(): void {
        this.importService.reset();
    }

    private mapQifCategory(qifCategory: string | undefined): string {
        if (!qifCategory) return KnownCategory.Uncategorized;

        // If it's already a valid category ID, use it directly
        const categories = this.ledgerStore.categories();
        if (categories.some(c => c.id === qifCategory)) {
            return qifCategory;
        }

        // Clean: remove brackets and take the last part after ':'
        const cleanNameRaw = qifCategory.replace(/[[\]]/g, '').trim();
        let cleanName = cleanNameRaw;
        if (cleanNameRaw.includes(':')) {
            const parts = cleanNameRaw.split(':');
            const lastPart = parts[parts.length - 1];
            if (lastPart) {
                cleanName = lastPart.trim();
            }
        }

        const match = categories.find(c => c.name.toLowerCase() === cleanName.toLowerCase());

        return match ? match.id : KnownCategory.Uncategorized;
    }

    // ── Edit Transaction ──────────────────────────────────────────────────────

    readonly entryForm = viewChild(TransactionEntryFormComponent);

    editTransaction(tx: ITransaction): void {
        if (typeof window !== 'undefined' && window.innerWidth < 640) {
            this.openEditTransactionMobile(tx);
        } else {
            this.entryForm()?.editTransaction(tx);
        }
    }

    async deleteTransaction(txId: string): Promise<void> {
        await this.ledgerStore.removeTransaction(txId);
        this.messageService.add({
            severity: 'success',
            summary: 'Transaction Deleted',
            detail: 'The transaction has been removed.',
            life: 3000
        });
    }

    // ── Helpers ───────────────────────────────────────────────────────────────

    formatCurrency(amount: number): string {
        return Money.formatCurrency(amount);
    }

    getAccountIcon(type: AccountType | undefined): string {
        switch (type) {
            case AccountType.Checking:
                return 'pi-building-columns';
            case AccountType.Savings:
                return 'pi-chart-line';
            case AccountType.Credit:
                return 'pi-credit-card';
            case AccountType.Cash:
                return 'pi-wallet';
            case AccountType.Mortgage:
                return 'pi-home';
            case AccountType.AutoLoan:
                return 'pi-car';
            case AccountType.PersonalLoan:
                return 'pi-percentage';
            default:
                return 'pi-building-columns';
        }
    }

    getAccountBalance(accId: string): number {
        const acc = this.accounts().find(a => a.id === accId);
        const acctTxs = this.transactions().filter(t => t.accountId === accId);
        const opening =
            acc?.openingBalance !== undefined
                ? acc.openingBalance
                : acctTxs.length === 0 && acc?.clearedBalance
                  ? acc.clearedBalance
                  : 0;
        return opening + acctTxs.reduce((s, t) => s + t.totalAmount, 0);
    }

    // ── Icons ─────────────────────────────────────────────────────────────────
}
