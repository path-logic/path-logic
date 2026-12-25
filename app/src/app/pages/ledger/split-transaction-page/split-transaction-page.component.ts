import { CommonModule } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    signal,
    untracked
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import type { Cents, ISODateString, ISplit, ITransaction } from '@core';
import { Money } from '@core';

import { AppShellComponent } from '../../../components/layout/app-shell/app-shell.component';
import { LedgerStore } from '../../../services/ledger-store/ledger.store';

export enum SplitSign {
    Positive = 'positive',
    Negative = 'negative'
}

/**
 * Dedicated full-page split transaction editor designed for mobile and touch devices.
 * Provides unconstrained vertical scrolling, penny-perfect sum calculation,
 * negative deduction toggling, category mapping, and 44px minimum touch targets.
 */
@Component({
    selector: 'split-transaction-page',
    standalone: true,
    imports: [CommonModule, FormsModule, AppShellComponent],
    templateUrl: './split-transaction-page.component.html',
    styleUrls: ['./split-transaction-page.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class SplitTransactionPageComponent {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    private readonly ledgerStore = inject(LedgerStore);

    private hydratedTxId: string | null = null;
    private splitIdCounter = 0;

    // Route parameters
    readonly accountId = signal<string>(this.route.snapshot?.paramMap?.get('accountId') || '');
    readonly transactionId = signal<string>(
        this.route.snapshot?.paramMap?.get('transactionId') || ''
    );

    // Store Signals
    readonly categories = this.ledgerStore.categories;
    readonly transactions = this.ledgerStore.transactions;

    // Transaction & Splits State
    readonly transaction = computed<ITransaction | null>(() => {
        const txId = this.transactionId();
        if (!txId || txId === 'new') return null;
        return this.transactions().find(t => t.id === txId) || null;
    });

    readonly totalAmount = signal<number>(0);
    readonly splits = signal<Array<ISplit>>([]);
    readonly splitSigns = signal<Record<string, SplitSign>>({});
    readonly rawAmountInputs = signal<Record<string, string>>({});
    readonly focusedSplitIndex = signal<number | null>(null);
    readonly payeeName = signal<string>('');
    readonly transactionDate = signal<string>('');

    // Computed Balancing State
    readonly sumSplits = computed(() => {
        return this.splits().reduce((sum, s) => sum + s.amount, 0);
    });

    readonly remainingAmount = computed(() => {
        return this.totalAmount() - this.sumSplits();
    });

    readonly isBalanced = computed(() => {
        return this.remainingAmount() === 0;
    });

    readonly isValid = computed(() => {
        return (
            this.isBalanced() &&
            this.splits().length >= 2 &&
            this.splits().every(s => s.categoryId && s.categoryId.trim().length > 0)
        );
    });

    constructor() {
        this.route.paramMap?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
            const accId = params.get('accountId');
            const txId = params.get('transactionId');
            if (accId !== null) {
                this.accountId.set(accId);
            }
            if (txId !== null && txId !== this.transactionId()) {
                this.hydratedTxId = null;
                this.transactionId.set(txId);
            }
        });

        effect(() => {
            const tx = this.transaction();
            if (tx && this.hydratedTxId !== tx.id) {
                this.hydratedTxId = tx.id;
                untracked(() => {
                    this.hydrateFromTransaction(tx);
                });
            } else if (!tx && this.hydratedTxId === null && this.splits().length === 0) {
                untracked(() => {
                    this.initEmptySplits();
                });
            }
        });
    }

    private nextSplitId(): string {
        this.splitIdCounter += 1;
        return `split-${Date.now()}-${this.splitIdCounter}`;
    }

    private hydrateFromTransaction(tx: ITransaction): void {
        this.totalAmount.set(tx.totalAmount);
        this.payeeName.set(tx.payee);
        this.transactionDate.set(tx.date);

        let hydratedSplits: Array<ISplit>;
        if (tx.splits && tx.splits.length > 0) {
            hydratedSplits = tx.splits.map(s => ({
                ...s,
                id: s.id || this.nextSplitId()
            }));
        } else {
            hydratedSplits = [
                {
                    id: this.nextSplitId(),
                    amount: tx.totalAmount,
                    categoryId: '',
                    memo: tx.memo || ''
                },
                {
                    id: this.nextSplitId(),
                    amount: 0 as Cents,
                    categoryId: '',
                    memo: ''
                }
            ];
        }

        const signs: Record<string, SplitSign> = {};
        const inputs: Record<string, string> = {};
        for (const s of hydratedSplits) {
            signs[s.id] = s.amount < 0 ? SplitSign.Negative : SplitSign.Positive;
            inputs[s.id] = this.getDollars(s.amount);
        }

        this.splits.set(hydratedSplits);
        this.splitSigns.set(signs);
        this.rawAmountInputs.set(inputs);
        this.focusedSplitIndex.set(null);
    }

    private initEmptySplits(): void {
        const s1: ISplit = {
            id: this.nextSplitId(),
            amount: 0 as Cents,
            categoryId: '',
            memo: ''
        };
        const s2: ISplit = {
            id: this.nextSplitId(),
            amount: 0 as Cents,
            categoryId: '',
            memo: ''
        };
        this.splits.set([s1, s2]);
        this.splitSigns.set({
            [s1.id]: SplitSign.Positive,
            [s2.id]: SplitSign.Positive
        });
        this.rawAmountInputs.set({
            [s1.id]: this.getDollars(0),
            [s2.id]: this.getDollars(0)
        });
    }

    // Amount Formatter helpers
    formatCurrency(cents: number): string {
        return Money.formatCurrency(cents as Cents);
    }

    getDollars(cents: number): string {
        const abs = Math.abs(cents);
        return (abs / 100).toFixed(2);
    }

    isSplitNegative(index: number): boolean {
        const split = this.splits()[index];
        if (!split) return false;
        const explicitSign = this.splitSigns()[split.id];
        if (explicitSign !== undefined) {
            return explicitSign === SplitSign.Negative;
        }
        return split.amount < 0;
    }

    getSplitInputValue(index: number): string {
        const split = this.splits()[index];
        if (!split) return '0.00';
        if (this.focusedSplitIndex() === index) {
            const raw = this.rawAmountInputs()[split.id];
            if (raw !== undefined) {
                return raw;
            }
        }
        return this.getDollars(split.amount);
    }

    onSplitAmountFocus(index: number): void {
        const split = this.splits()[index];
        this.focusedSplitIndex.set(index);
        if (split) {
            this.rawAmountInputs.update(prev => ({
                ...prev,
                [split.id]: prev[split.id] ?? this.getDollars(split.amount)
            }));
        }
    }

    onSplitAmountBlur(index: number): void {
        if (this.focusedSplitIndex() === index) {
            this.focusedSplitIndex.set(null);
        }
        const split = this.splits()[index];
        if (split) {
            this.rawAmountInputs.update(prev => ({
                ...prev,
                [split.id]: this.getDollars(split.amount)
            }));
        }
    }

    // Split Line Actions
    updateSplitAmount(index: number, newAmountCents: number): void {
        const normalizedCents = newAmountCents === 0 ? 0 : newAmountCents;
        const targetSplit = this.splits()[index];
        this.splits.update(current => {
            const copy = [...current];
            const item = copy[index];
            if (item) {
                copy[index] = { ...item, amount: normalizedCents as Cents };
            }
            return copy;
        });
        if (targetSplit) {
            if (normalizedCents < 0) {
                this.splitSigns.update(prev => ({
                    ...prev,
                    [targetSplit.id]: SplitSign.Negative
                }));
            } else if (normalizedCents > 0) {
                this.splitSigns.update(prev => ({
                    ...prev,
                    [targetSplit.id]: SplitSign.Positive
                }));
            }
            if (this.focusedSplitIndex() !== index) {
                this.rawAmountInputs.update(prev => ({
                    ...prev,
                    [targetSplit.id]: this.getDollars(normalizedCents)
                }));
            }
        }
    }

    onSplitAmountInputChange(index: number, rawValue: string): void {
        const currentSplit = this.splits()[index];
        if (!currentSplit) return;

        const trimmed = rawValue.trim();
        const hasLeadingMinus = trimmed.startsWith('-');
        const cleanedForDisplay = hasLeadingMinus ? trimmed.slice(1) : rawValue;

        this.rawAmountInputs.update(prev => ({
            ...prev,
            [currentSplit.id]: cleanedForDisplay
        }));

        if (hasLeadingMinus) {
            this.splitSigns.update(prev => ({
                ...prev,
                [currentSplit.id]: SplitSign.Negative
            }));
        }

        const isNegative = hasLeadingMinus || this.isSplitNegative(index);
        const parsed = parseFloat(cleanedForDisplay.replace(/,/g, ''));
        const absCents = Number.isNaN(parsed) ? 0 : Math.round(Math.abs(parsed) * 100);
        const signedCents = absCents === 0 ? 0 : isNegative ? -absCents : absCents;

        this.splits.update(current => {
            const copy = [...current];
            const item = copy[index];
            if (item) {
                copy[index] = { ...item, amount: signedCents as Cents };
            }
            return copy;
        });
    }

    updateSplitCategory(index: number, categoryId: string): void {
        this.splits.update(current => {
            const copy = [...current];
            const item = copy[index];
            if (item) {
                copy[index] = { ...item, categoryId };
            }
            return copy;
        });
    }

    updateSplitMemo(index: number, memo: string): void {
        this.splits.update(current => {
            const copy = [...current];
            const item = copy[index];
            if (item) {
                copy[index] = { ...item, memo };
            }
            return copy;
        });
    }

    toggleSplitSign(index: number): void {
        const item = this.splits()[index];
        if (!item) return;

        const currentlyNegative = this.isSplitNegative(index);
        const nextSign = currentlyNegative ? SplitSign.Positive : SplitSign.Negative;

        this.splitSigns.update(prev => ({
            ...prev,
            [item.id]: nextSign
        }));

        if (item.amount !== 0) {
            const absAmount = Math.abs(item.amount);
            const nextAmount = (nextSign === SplitSign.Negative ? -absAmount : absAmount) as Cents;
            this.splits.update(current => {
                const copy = [...current];
                if (copy[index]) {
                    copy[index] = { ...item, amount: nextAmount };
                }
                return copy;
            });
        }
    }

    addSplit(): void {
        const defaultCat = this.categories()[0]?.id || '';
        const remainder = this.remainingAmount();
        const newId = this.nextSplitId();
        const initialAmount = (remainder !== 0 ? remainder : 0) as Cents;
        const initialSign = initialAmount < 0 ? SplitSign.Negative : SplitSign.Positive;

        this.splitSigns.update(prev => ({
            ...prev,
            [newId]: initialSign
        }));
        this.rawAmountInputs.update(prev => ({
            ...prev,
            [newId]: this.getDollars(initialAmount)
        }));
        this.splits.update(current => [
            ...current,
            {
                id: newId,
                amount: initialAmount,
                categoryId: defaultCat,
                memo: ''
            }
        ]);
    }

    removeSplit(index: number): void {
        if (this.splits().length <= 1) return;
        const removed = this.splits()[index];
        this.splits.update(current => current.filter((_, i) => i !== index));
        if (removed) {
            this.splitSigns.update(prev =>
                Object.fromEntries(Object.entries(prev).filter(([key]) => key !== removed.id))
            );
            this.rawAmountInputs.update(prev =>
                Object.fromEntries(Object.entries(prev).filter(([key]) => key !== removed.id))
            );
        }
        if (this.focusedSplitIndex() === index) {
            this.focusedSplitIndex.set(null);
        }
    }

    autoFillRemainder(): void {
        const diff = this.remainingAmount();
        if (diff === 0) return;

        const currentSplits = this.splits();
        if (currentSplits.length === 0) return;

        const lastIdx = currentSplits.length - 1;
        const lastItem = currentSplits[lastIdx];
        if (lastItem) {
            this.updateSplitAmount(lastIdx, lastItem.amount + diff);
        }
    }

    cancel(): void {
        const accId = this.accountId();
        if (accId) {
            void this.router.navigate(['/accounts', accId]);
        } else {
            void this.router.navigate(['/accounts']);
        }
    }

    async saveSplits(): Promise<void> {
        if (!this.isValid()) return;

        const tx = this.transaction();
        if (tx) {
            const updatedTx: ITransaction = {
                ...tx,
                splits: this.splits().map((s, i) => ({
                    ...s,
                    id: s.id || `split-${tx.id}-${i + 1}`
                })),
                updatedAt: new Date().toISOString() as ISODateString
            };
            await this.ledgerStore.updateTransaction(updatedTx);
        }

        this.cancel();
    }
}
