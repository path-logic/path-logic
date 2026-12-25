import type {
    IAccount,
    ICategory,
    ICreditCardDetails,
    ILoanDetails,
    IPayee,
    IRecurringSchedule,
    ITransaction,
    ITransfer
} from '../../domain/types';
import { generateImportHash } from '../../engine/hashing';
import type { IAncillaryPayload, IExportMetadata } from '../types/export-import.types';

export interface IExportPackageContent {
    folderName: string;
    metadata: IExportMetadata;
    accounts: Array<{
        account: IAccount;
        transactions: Array<ITransaction>;
    }>;
    ancillaryPayload: IAncillaryPayload;
}

export interface IConsolidatedOutputPackage {
    targetFolderName: string;
    metadata: Partial<IExportMetadata>;
    accounts: Array<{
        account: IAccount;
        transactions: Array<ITransaction>;
    }>;
    ancillaryPayload: IAncillaryPayload;
    mergedAccountCount: number;
    mergedTransactionCount: number;
    sourceFoldersCombined: Array<string>;
}

/**
 * ExportConsolidator diffs and merges multiple exports created on the same day into a unified export package.
 * Latest export timestamp is assumed authoritative while non-duplicate historical records are preserved.
 *
 * Deduplication strategy:
 *   - When a transaction carries a persistent `id`, dedupe by `id` (so distinct identical same-day
 *     transactions are never dropped, while updates to the same transaction across same-day exports merge).
 *   - When `id` is absent/empty (e.g., QIF-parsed records), dedupe by an occurrence-indexed hash
 *     (`${baseHash}#${occurrenceIndexWithinPackage}`) so legitimate identical same-day transactions
 *     within a package are preserved while matching occurrences across same-day packages coalesce cleanly.
 */
export const ExportConsolidator = {
    /**
     * Consolidates multiple same-day export package contents into a single unified output package.
     */
    consolidateSameDayExports: (
        packages: Array<IExportPackageContent>,
        targetFolderName: string
    ): IConsolidatedOutputPackage => {
        if (!packages || packages.length === 0) {
            throw new Error('Cannot consolidate empty export package list');
        }

        // Sort chronologically by createdAt (oldest first, so newest overwrites in merge)
        const sortedPackages = [...packages].sort(
            (a, b) =>
                new Date(a.metadata.createdAt).getTime() - new Date(b.metadata.createdAt).getTime()
        );

        const mergedAccountMap = new Map<string, IAccount>();
        const accountTxMap = new Map<string, Map<string, ITransaction>>();

        const categoryMap = new Map<string, ICategory>();
        const payeeMap = new Map<string, IPayee>();
        const scheduleMap = new Map<string, IRecurringSchedule>();
        const transferMap = new Map<string, ITransfer>();
        const loanDetailsMap: Record<string, ILoanDetails> = {};
        const creditCardDetailsMap: Record<string, ICreditCardDetails> = {};
        let mergedFeatureFlags: Record<string, boolean> = {};
        let mergedUserSettings: Record<string, unknown> = {};

        for (const pkg of sortedPackages) {
            // Merge Ancillary Settings
            for (const cat of pkg.ancillaryPayload.categories || []) {
                categoryMap.set(cat.id, { ...cat });
            }
            for (const payee of pkg.ancillaryPayload.payees || []) {
                payeeMap.set(payee.id, { ...payee });
            }
            for (const sched of pkg.ancillaryPayload.recurringSchedules || []) {
                scheduleMap.set(sched.id, { ...sched });
            }
            for (const transfer of pkg.ancillaryPayload.transfers || []) {
                transferMap.set(transfer.id, { ...transfer });
            }
            if (pkg.ancillaryPayload.loanDetails) {
                Object.assign(loanDetailsMap, pkg.ancillaryPayload.loanDetails);
            }
            if (pkg.ancillaryPayload.creditCardDetails) {
                Object.assign(creditCardDetailsMap, pkg.ancillaryPayload.creditCardDetails);
            }
            mergedFeatureFlags = { ...mergedFeatureFlags, ...pkg.ancillaryPayload.featureFlags };
            mergedUserSettings = { ...mergedUserSettings, ...pkg.ancillaryPayload.userSettings };

            // Merge Accounts & Transactions
            for (const accObj of pkg.accounts) {
                const acc = accObj.account;
                mergedAccountMap.set(acc.id, { ...acc });

                if (acc.loanDetails) {
                    loanDetailsMap[acc.id] = acc.loanDetails;
                }
                if (acc.creditCardDetails) {
                    creditCardDetailsMap[acc.id] = acc.creditCardDetails;
                }

                let txMap = accountTxMap.get(acc.id);
                if (!txMap) {
                    txMap = new Map<string, ITransaction>();
                    accountTxMap.set(acc.id, txMap);
                }

                // Track per-package occurrence counts for identical same-day hash collisions
                const occurrenceByHash = new Map<string, number>();

                for (const tx of accObj.transactions) {
                    const hasPersistentId = Boolean(tx.id && tx.id.trim().length > 0);
                    let dedupeKey: string;
                    if (hasPersistentId) {
                        dedupeKey = `id:${tx.id}`;
                    } else {
                        const baseHash = generateImportHash(tx.date, tx.totalAmount, tx.payee);
                        const occ = occurrenceByHash.get(baseHash) ?? 0;
                        occurrenceByHash.set(baseHash, occ + 1);
                        dedupeKey = `hash:${baseHash}#${occ}`;
                    }
                    // Store transaction indexed by stable key (newest package overwrites matching key)
                    txMap.set(dedupeKey, { ...tx });
                }
            }
        }

        const consolidatedAccounts: Array<{
            account: IAccount;
            transactions: Array<ITransaction>;
        }> = [];
        let totalTxCount = 0;

        for (const [accId, account] of mergedAccountMap.entries()) {
            const txMap = accountTxMap.get(accId);
            const txList = txMap ? Array.from(txMap.values()) : [];
            // Sort transactions by date
            txList.sort((a, b) => a.date.localeCompare(b.date));

            totalTxCount += txList.length;
            consolidatedAccounts.push({
                account,
                transactions: txList
            });
        }

        const consolidatedAncillary: IAncillaryPayload = {
            categories: Array.from(categoryMap.values()),
            payees: Array.from(payeeMap.values()),
            recurringSchedules: Array.from(scheduleMap.values()),
            ...(transferMap.size > 0 ? { transfers: Array.from(transferMap.values()) } : {}),
            ...(Object.keys(loanDetailsMap).length > 0 ? { loanDetails: loanDetailsMap } : {}),
            ...(Object.keys(creditCardDetailsMap).length > 0
                ? { creditCardDetails: creditCardDetailsMap }
                : {}),
            featureFlags: mergedFeatureFlags,
            userSettings: mergedUserSettings
        };

        const latestPkg = sortedPackages[sortedPackages.length - 1];

        return {
            targetFolderName,
            metadata: {
                exportId: `consolidated-${Date.now()}`,
                createdAt: new Date().toISOString(),
                appVersion: latestPkg?.metadata.appVersion || '0.1.0',
                coreVersion: latestPkg?.metadata.coreVersion || '0.1.0'
            },
            accounts: consolidatedAccounts,
            ancillaryPayload: consolidatedAncillary,
            mergedAccountCount: consolidatedAccounts.length,
            mergedTransactionCount: totalTxCount,
            sourceFoldersCombined: sortedPackages.map(p => p.folderName)
        };
    }
};
