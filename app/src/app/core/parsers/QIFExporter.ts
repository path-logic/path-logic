import type { IAccount, ITransaction } from '../domain/types';
import { AccountType, TransactionStatus } from '../domain/types';

export type CategoryNameMap = Map<string, string> | Record<string, string>;

/**
 * QIFExporter handles serializing ledger data back into Quicken Interchange Format.
 * Essential for user-owned data portability and backups.
 */
export const QIFExporter = {
    /**
     * Exports an account and its transactions to QIF format.
     * Optionally accepts a categoryMap (ID -> Name) so human-readable category names
     * are emitted instead of raw internal IDs.
     */
    exportAccount: (
        account: IAccount,
        transactions: Array<ITransaction>,
        categoryMap?: CategoryNameMap
    ): string => {
        const lines: Array<string> = [];

        // 1. Account Header
        lines.push('!Account');
        lines.push(`N${account.name}`);
        lines.push(`T${mapAccountType(account.type)}`);
        lines.push('^');

        // 2. Transaction Header
        lines.push(`!Type:${mapAccountType(account.type)}`);

        // 3. Transactions
        for (const tx of transactions) {
            lines.push(`D${formatDate(tx.date)}`);
            lines.push(`T${(tx.totalAmount / 100).toFixed(2)}`);

            const clearedCode = mapClearedStatus(tx.status);
            if (clearedCode) {
                lines.push(`C${clearedCode}`);
            }

            lines.push(`P${tx.payee}`);

            if (tx.memo) {
                lines.push(`M${tx.memo}`);
            }

            if (tx.checkNumber) {
                lines.push(`N${tx.checkNumber}`);
            }

            // Splits
            if (tx.splits.length > 1) {
                for (const split of tx.splits) {
                    lines.push(`S${resolveCategoryName(split.categoryId, categoryMap)}`);
                    lines.push(`E${split.memo || ''}`);
                    lines.push(`$${(split.amount / 100).toFixed(2)}`);
                }
            } else if (tx.splits[0]) {
                // Single category
                lines.push(`L${resolveCategoryName(tx.splits[0].categoryId, categoryMap)}`);
            }

            lines.push('^');
        }

        return lines.join('\n');
    }
};

function resolveCategoryName(
    categoryId: string | null | undefined,
    categoryMap?: CategoryNameMap
): string {
    if (!categoryId) return '';
    if (!categoryMap) return categoryId;
    if (categoryMap instanceof Map) {
        return categoryMap.get(categoryId) ?? categoryId;
    }
    return categoryMap[categoryId] ?? categoryId;
}

function mapClearedStatus(status: TransactionStatus): string | null {
    switch (status) {
        case TransactionStatus.Reconciled:
            return 'R';
        case TransactionStatus.Cleared:
            return '*';
        case TransactionStatus.Pending:
        default:
            return null;
    }
}

/**
 * Maps Path Logic AccountType to QIF !Type
 */
function mapAccountType(type: AccountType): string {
    switch (type) {
        case AccountType.Checking:
        case AccountType.Savings:
            return 'Bank';
        case AccountType.Credit:
            return 'CCard';
        case AccountType.Cash:
            return 'Cash';
        case AccountType.Mortgage:
            return 'Mort';
        case AccountType.AutoLoan:
        case AccountType.PersonalLoan:
            return 'Oth L';
        default:
            return 'Bank';
    }
}

/**
 * Formats ISO date to QIF date (M/D/YYYY)
 */
function formatDate(isoDate: string): string {
    const clean = isoDate.slice(0, 10);
    const [year, month, day] = clean.split('-');
    return `${parseInt(month ?? '1', 10)}/${parseInt(day ?? '1', 10)}/${year}`;
}
