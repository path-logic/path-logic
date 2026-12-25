import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    inject,
    input,
    output,
    signal
} from '@angular/core';
import type { IAccount, ICategory, ISplit, ITransaction } from '@core';

import { QIFExporter } from '../../../core/parsers/QIFExporter';
import { LedgerStore } from '../../../services/ledger-store/ledger.store';

/**
 * Visual button variants for local QIF export trigger.
 */
export enum LocalQifButtonVariant {
    Primary = 'primary',
    Outline = 'outline'
}

/**
 * Metadata emitted after a local QIF browser download completes.
 */
export interface ILocalQifExportResult {
    filename: string;
    accountCount: number;
    transactionCount: number;
    byteLength: number;
}

function getLocalIsoDateString(now: Date = new Date()): string {
    const year: string = String(now.getFullYear());
    const month: string = String(now.getMonth() + 1).padStart(2, '0');
    const day: string = String(now.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

function slugifyAccountName(name: string): string {
    const slug: string = name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    return slug.length > 0 ? slug : 'account';
}

function buildCategoryPathMap(categories: Array<ICategory>): Map<string, string> {
    const byId = new Map<string, ICategory>(
        categories.map((cat: ICategory): [string, ICategory] => [cat.id, cat])
    );
    const pathMap = new Map<string, string>();

    for (const cat of categories) {
        if (cat.parentId) {
            const parent: ICategory | undefined = byId.get(cat.parentId);
            pathMap.set(cat.id, parent ? `${parent.name}:${cat.name}` : cat.name);
        } else {
            pathMap.set(cat.id, cat.name);
        }
    }

    return pathMap;
}

/**
 * Standalone local `.qif` file export button (and optional account scope selector).
 * Generates a standards-compliant Quicken Interchange Format `.qif` Blob directly
 * in the browser without requiring Google Drive authentication or cloud storage.
 */
@Component({
    selector: 'local-qif-export-button',
    standalone: true,
    imports: [],
    templateUrl: './local-qif-export-button.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class LocalQifExportButtonComponent {
    private readonly ledgerStore: LedgerStore = inject(LedgerStore);
    private readonly destroyRef: DestroyRef = inject(DestroyRef);

    readonly LocalQifButtonVariant = LocalQifButtonVariant;

    /**
     * Optional fixed account ID to export.
     * When omitted (`null`), exports all active accounts (or user-selected account if `showAccountSelector` is true)
     * into a combined single `.qif` file.
     */
    readonly accountId = input<string | null>(null);

    /**
     * Whether to render an inline account selector dropdown when `accountId` is not fixed.
     */
    readonly showAccountSelector = input<boolean>(false);

    /**
     * Accessible button label.
     */
    readonly label = input<string>('Download Local .QIF');

    /**
     * Button visual style variant.
     */
    readonly variant = input<LocalQifButtonVariant>(LocalQifButtonVariant.Outline);

    /**
     * Emits summary metadata after triggering the `.qif` browser download.
     */
    readonly exported = output<ILocalQifExportResult>();

    readonly selectedScopeAccountId = signal<string>('');
    readonly justDownloaded = signal<boolean>(false);
    readonly lastExportSummary = signal<string | null>(null);

    private feedbackTimer: ReturnType<typeof setTimeout> | null = null;

    readonly activeAccounts = computed((): Array<IAccount> => {
        return this.ledgerStore.accounts().filter((a: IAccount): boolean => !a.deletedAt);
    });

    readonly effectiveAccountId = computed((): string | null => {
        const fixedId: string | null = this.accountId();
        if (fixedId) {
            return fixedId;
        }
        const selectedId: string = this.selectedScopeAccountId();
        return selectedId.length > 0 ? selectedId : null;
    });

    readonly targetAccounts = computed((): Array<IAccount> => {
        const targetId: string | null = this.effectiveAccountId();
        if (targetId) {
            return this.ledgerStore
                .accounts()
                .filter((a: IAccount): boolean => a.id === targetId && !a.deletedAt);
        }
        return this.activeAccounts();
    });

    readonly canExport = computed((): boolean => this.targetAccounts().length > 0);

    constructor() {
        this.destroyRef.onDestroy((): void => {
            if (this.feedbackTimer !== null) {
                clearTimeout(this.feedbackTimer);
            }
        });
    }

    onScopeAccountChange(event: Event): void {
        const selectEl: HTMLSelectElement = event.target as HTMLSelectElement;
        this.selectedScopeAccountId.set(selectEl.value);
    }

    /**
     * Builds the `.qif` text payload for the target account(s).
     */
    buildQifPayload(): { content: string; filename: string; transactionCount: number } {
        const accountsToExport: Array<IAccount> = this.targetAccounts();
        const allTransactions: Array<ITransaction> = this.ledgerStore.transactions();
        const categoryPathMap: Map<string, string> = buildCategoryPathMap(
            this.ledgerStore.categories()
        );

        const qifSections: Array<string> = [];
        let totalTransactions: number = 0;

        for (const account of accountsToExport) {
            const accountTxs: Array<ITransaction> = allTransactions
                .filter((tx: ITransaction): boolean => tx.accountId === account.id)
                .sort((a: ITransaction, b: ITransaction): number => a.date.localeCompare(b.date))
                .map(
                    (tx: ITransaction): ITransaction => ({
                        ...tx,
                        splits: tx.splits.map(
                            (split: ISplit): ISplit => ({
                                ...split,
                                categoryId: split.categoryId
                                    ? (categoryPathMap.get(split.categoryId) ?? split.categoryId)
                                    : null
                            })
                        )
                    })
                );

            totalTransactions += accountTxs.length;
            qifSections.push(QIFExporter.exportAccount(account, accountTxs));
        }

        const dateStamp: string = getLocalIsoDateString();
        const singleAccount: IAccount | undefined =
            accountsToExport.length === 1 ? accountsToExport[0] : undefined;
        const filename: string = singleAccount
            ? `path-logic-${slugifyAccountName(singleAccount.name)}-${dateStamp}.qif`
            : `path-logic-all-accounts-${dateStamp}.qif`;

        return {
            content: qifSections.join('\n'),
            filename,
            transactionCount: totalTransactions
        };
    }

    /**
     * Generates a `.qif` Blob and triggers an immediate local browser file download.
     */
    downloadLocalQif(): void {
        if (!this.canExport()) {
            return;
        }

        const { content, filename, transactionCount } = this.buildQifPayload();
        const blob: Blob = new Blob([content], { type: 'application/qif;charset=utf-8' });
        const objectUrl: string = URL.createObjectURL(blob);

        try {
            const anchor: HTMLAnchorElement = document.createElement('a');
            anchor.href = objectUrl;
            anchor.download = filename;
            anchor.style.display = 'none';
            document.body.appendChild(anchor);
            anchor.click();
            document.body.removeChild(anchor);
        } finally {
            URL.revokeObjectURL(objectUrl);
        }

        const accountCount: number = this.targetAccounts().length;
        this.justDownloaded.set(true);
        this.lastExportSummary.set(
            `Exported ${accountCount} ${accountCount === 1 ? 'account' : 'accounts'} (${transactionCount} ${transactionCount === 1 ? 'transaction' : 'transactions'}) to ${filename}`
        );

        if (this.feedbackTimer !== null) {
            clearTimeout(this.feedbackTimer);
        }
        this.feedbackTimer = setTimeout((): void => {
            this.justDownloaded.set(false);
            this.feedbackTimer = null;
        }, 2500);

        this.exported.emit({
            filename,
            accountCount,
            transactionCount,
            byteLength: blob.size
        });
    }
}
