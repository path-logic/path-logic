import { inject, Injectable, signal, type WritableSignal } from '@angular/core';
import {
    AccountType,
    Frequency,
    KnownCategory,
    PaymentMethod,
    ScheduleType,
    TransactionStatus,
    type IAccount,
    type IPayee,
    type IRecurringSchedule,
    type ISODateString,
    type ITransaction
} from '@core';

import { LedgerStore } from '../ledger-store/ledger.store';

function formatLocalIsoDate(baseDate: Date, dayOffset: number): ISODateString {
    const d: Date = new Date(
        baseDate.getFullYear(),
        baseDate.getMonth(),
        baseDate.getDate() + dayOffset
    );
    const year: string = String(d.getFullYear());
    const month: string = String(d.getMonth() + 1).padStart(2, '0');
    const day: string = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Manages the isolated, in-memory Demo Mode session.
 *
 * Security & Isolation Guarantees:
 * - Never triggers Firebase / Google SSO authentication.
 * - Never reads from or writes to Google Drive.
 * - Keeps `LedgerStore.userId = null` and `vaultPassphrase = null` so `commitToLocal()`
 *   never overwrites any real encrypted IndexedDB snapshot on the device.
 */
@Injectable({ providedIn: 'root' })
export class DemoModeService {
    private readonly ledgerStore: LedgerStore = inject(LedgerStore);

    /** True while the user is exploring the isolated local-only sample ledger. */
    readonly isDemoMode: WritableSignal<boolean> = signal<boolean>(false);

    /**
     * Initializes an isolated in-memory SQLite ledger populated with realistic
     * Checking, Savings, Credit Card, and Mortgage accounts, custom categories,
     * payees, split transactions, and recurring schedules.
     */
    async startDemoSession(): Promise<void> {
        // 1. Reset any prior in-memory database state and ensure persistence credentials remain null
        this.ledgerStore.reset();
        this.ledgerStore.userId = null;
        this.ledgerStore.setVaultPassphrase(null);

        // 2. Boot fresh in-memory SQLite database (auto-seeds DEFAULT_CATEGORIES & aliases)
        await this.ledgerStore.initialize();

        const today: Date = new Date();
        const nowIso: ISODateString = today.toISOString();

        // 3. Create custom hierarchical categories to showcase parent + child CRUD
        const subscriptionsParent = await this.ledgerStore.createCategory('Subscriptions', null);
        await this.ledgerStore.updateCategory({
            ...subscriptionsParent,
            description: 'Recurring digital memberships and cloud tools',
            updatedAt: nowIso
        });
        const streamingSubcat = await this.ledgerStore.createCategory(
            'Streaming & Cloud',
            subscriptionsParent.id
        );

        // 4. Seed realistic payees with locations and default categories
        const payrollPayee: IPayee = await this.createDetailedPayee({
            name: 'Apex Systems Payroll',
            city: 'Austin',
            state: 'TX',
            defaultCategoryId: KnownCategory.Paycheck,
            notes: 'Bi-weekly direct deposit employer',
            nowIso
        });
        const groceriesPayee: IPayee = await this.createDetailedPayee({
            name: 'Whole Foods Market',
            city: 'Austin',
            state: 'TX',
            defaultCategoryId: KnownCategory.Groceries,
            notes: 'Flagship downtown grocery store',
            nowIso
        });
        const electricPayee: IPayee = await this.createDetailedPayee({
            name: 'Austin Energy',
            city: 'Austin',
            state: 'TX',
            defaultCategoryId: KnownCategory.Electricity,
            notes: 'Municipal electric utility',
            nowIso
        });
        const coffeePayee: IPayee = await this.createDetailedPayee({
            name: 'Blue Bottle Coffee',
            city: 'Austin',
            state: 'TX',
            defaultCategoryId: KnownCategory.CoffeeShops,
            notes: 'Morning espresso & meetings',
            nowIso
        });
        const mortgagePayee: IPayee = await this.createDetailedPayee({
            name: 'Rocket Mortgage',
            city: 'Detroit',
            state: 'MI',
            defaultCategoryId: KnownCategory.RentMortgage,
            notes: '30-year fixed residential mortgage servicer',
            nowIso
        });
        const savingsPayee: IPayee = await this.createDetailedPayee({
            name: 'Ally Bank',
            city: 'Sandy',
            state: 'UT',
            defaultCategoryId: KnownCategory.Interest,
            notes: 'High-yield savings APY distribution',
            nowIso
        });
        const streamingPayee: IPayee = await this.createDetailedPayee({
            name: 'Cloud & Media Bundle',
            city: 'San Francisco',
            state: 'CA',
            defaultCategoryId: streamingSubcat.id,
            notes: 'Monthly cloud backup and streaming plan',
            nowIso
        });
        const internetPayee: IPayee = await this.createDetailedPayee({
            name: 'Google Fiber',
            city: 'Austin',
            state: 'TX',
            defaultCategoryId: KnownCategory.Internet,
            notes: '1 Gbps residential fiber internet',
            nowIso
        });

        // 5. Seed Checking, Savings, Credit Card, and Mortgage accounts
        const accounts: Array<IAccount> = [
            {
                id: 'demo-acct-checking',
                name: 'Premier Checking',
                type: AccountType.Checking,
                institutionName: 'Chase Bank',
                accountNumber: '•••• 4821',
                openingBalance: 620000,
                openingDate: formatLocalIsoDate(today, -90),
                clearedBalance: 620000,
                pendingBalance: 620000,
                isActive: true,
                isFavorite: true,
                deletedAt: null,
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-acct-savings',
                name: 'High-Yield Reserve',
                type: AccountType.Savings,
                institutionName: 'Ally Bank',
                accountNumber: '•••• 9104',
                openingBalance: 3250000,
                openingDate: formatLocalIsoDate(today, -180),
                clearedBalance: 3250000,
                pendingBalance: 3250000,
                isActive: true,
                isFavorite: true,
                deletedAt: null,
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-acct-credit',
                name: 'Sapphire Reserve',
                type: AccountType.Credit,
                institutionName: 'Chase Bank',
                accountNumber: '•••• 7732',
                openingBalance: -84000,
                openingDate: formatLocalIsoDate(today, -120),
                clearedBalance: -84000,
                pendingBalance: -84000,
                isActive: true,
                isFavorite: true,
                deletedAt: null,
                creditCardDetails: {
                    creditLimit: 2500000,
                    interestRate: 0.2199,
                    paymentDueDay: 18,
                    minimumPayment: 3500,
                    promotionalRates: []
                },
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-acct-mortgage',
                name: 'Primary Residence Mortgage',
                type: AccountType.Mortgage,
                institutionName: 'Rocket Mortgage',
                accountNumber: '•••• 3091',
                openingBalance: -34200000,
                openingDate: '2023-06-01',
                clearedBalance: -34200000,
                pendingBalance: -34200000,
                isActive: true,
                isFavorite: true,
                deletedAt: null,
                loanDetails: {
                    originalAmount: 38000000,
                    interestRate: 0.0525,
                    termMonths: 360,
                    monthlyPayment: 248500,
                    principalAndInterestPayment: 209800,
                    paymentDueDay: 1,
                    startDate: '2023-06-01',
                    paymentFrequency: Frequency.Monthly,
                    compoundingFrequency: Frequency.Monthly,
                    isAdjustableRate: false,
                    metadata: {
                        propertyAddress: '742 Evergreen Terrace, Austin, TX',
                        propertyValue: 51500000,
                        escrowIncluded: true,
                        escrowAmount: 38700,
                        propertyTaxAnnual: 324000,
                        homeInsuranceAnnual: 140400
                    }
                },
                createdAt: nowIso,
                updatedAt: nowIso
            }
        ];

        for (const account of accounts) {
            await this.ledgerStore.addAccount(account);
        }

        // 6. Seed penny-perfect transactions (including multi-split paycheck & mortgage)
        const transactions: Array<ITransaction> = [
            {
                id: 'demo-tx-paycheck-1',
                accountId: 'demo-acct-checking',
                payeeId: payrollPayee.id,
                date: formatLocalIsoDate(today, -12),
                payee: payrollPayee.name,
                memo: 'Bi-weekly payroll deposit (Net after taxes & deductions)',
                totalAmount: 425000,
                status: TransactionStatus.Reconciled,
                splits: [
                    {
                        id: 'demo-split-pay-gross',
                        categoryId: KnownCategory.GrossPay,
                        memo: 'Base salary gross pay',
                        amount: 580000
                    },
                    {
                        id: 'demo-split-pay-fedtax',
                        categoryId: KnownCategory.FederalTax,
                        memo: 'Federal income tax withholding',
                        amount: -98000
                    },
                    {
                        id: 'demo-split-pay-401k',
                        categoryId: KnownCategory.FourOhOneK,
                        memo: 'Pre-tax 401(k) contribution',
                        amount: -36000
                    },
                    {
                        id: 'demo-split-pay-health',
                        categoryId: KnownCategory.HealthInsurance,
                        memo: 'Employee health plan premium',
                        amount: -21000
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-paycheck-1',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-mortgage-checking',
                accountId: 'demo-acct-checking',
                payeeId: mortgagePayee.id,
                date: formatLocalIsoDate(today, -9),
                payee: mortgagePayee.name,
                memo: 'Monthly P&I + Escrow payment',
                totalAmount: -248500,
                status: TransactionStatus.Cleared,
                splits: [
                    {
                        id: 'demo-split-mort-prin',
                        categoryId: KnownCategory.MortgagePrincipal,
                        memo: 'Principal reduction',
                        amount: -60200
                    },
                    {
                        id: 'demo-split-mort-int',
                        categoryId: KnownCategory.MortgageInterest,
                        memo: 'Monthly mortgage interest',
                        amount: -149600
                    },
                    {
                        id: 'demo-split-mort-escrow',
                        categoryId: KnownCategory.Escrow,
                        memo: 'Tax & insurance escrow deposit',
                        amount: -38700
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-mortgage-checking',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-mortgage-principal-credit',
                accountId: 'demo-acct-mortgage',
                payeeId: mortgagePayee.id,
                date: formatLocalIsoDate(today, -9),
                payee: mortgagePayee.name,
                memo: 'Principal payment applied to loan balance',
                totalAmount: 60200,
                status: TransactionStatus.Cleared,
                splits: [
                    {
                        id: 'demo-split-mort-credit',
                        categoryId: KnownCategory.MortgagePrincipal,
                        memo: 'Principal applied',
                        amount: 60200
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-mortgage-credit',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-savings-interest',
                accountId: 'demo-acct-savings',
                payeeId: savingsPayee.id,
                date: formatLocalIsoDate(today, -7),
                payee: savingsPayee.name,
                memo: 'Monthly 4.20% APY interest dividend',
                totalAmount: 11375,
                status: TransactionStatus.Cleared,
                splits: [
                    {
                        id: 'demo-split-savings-int',
                        categoryId: KnownCategory.Interest,
                        memo: 'Monthly HYSA interest',
                        amount: 11375
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-savings-int',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-electric',
                accountId: 'demo-acct-checking',
                payeeId: electricPayee.id,
                date: formatLocalIsoDate(today, -5),
                payee: electricPayee.name,
                memo: 'Monthly residential electric service',
                totalAmount: -14280,
                status: TransactionStatus.Cleared,
                splits: [
                    {
                        id: 'demo-split-electric',
                        categoryId: KnownCategory.Electricity,
                        memo: 'Electric bill',
                        amount: -14280
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-electric',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-groceries',
                accountId: 'demo-acct-credit',
                payeeId: groceriesPayee.id,
                date: formatLocalIsoDate(today, -3),
                payee: groceriesPayee.name,
                memo: 'Weekly household groceries & produce',
                totalAmount: -18640,
                status: TransactionStatus.Cleared,
                splits: [
                    {
                        id: 'demo-split-groceries',
                        categoryId: KnownCategory.Groceries,
                        memo: 'Weekly groceries',
                        amount: -18640
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-groceries',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-coffee',
                accountId: 'demo-acct-credit',
                payeeId: coffeePayee.id,
                date: formatLocalIsoDate(today, -1),
                payee: coffeePayee.name,
                memo: 'Pour-over coffee & pastry',
                totalAmount: -1125,
                status: TransactionStatus.Cleared,
                splits: [
                    {
                        id: 'demo-split-coffee',
                        categoryId: KnownCategory.CoffeeShops,
                        memo: 'Coffee shop',
                        amount: -1125
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-coffee',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-streaming-pending',
                accountId: 'demo-acct-credit',
                payeeId: streamingPayee.id,
                date: formatLocalIsoDate(today, 0),
                payee: streamingPayee.name,
                memo: 'Monthly cloud storage & streaming bundle',
                totalAmount: -2499,
                status: TransactionStatus.Pending,
                splits: [
                    {
                        id: 'demo-split-streaming',
                        categoryId: streamingSubcat.id,
                        memo: 'Monthly digital bundle',
                        amount: -2499
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-streaming',
                createdAt: nowIso,
                updatedAt: nowIso
            },
            {
                id: 'demo-tx-internet-pending',
                accountId: 'demo-acct-checking',
                payeeId: internetPayee.id,
                date: formatLocalIsoDate(today, 1),
                payee: internetPayee.name,
                memo: 'Scheduled fiber internet autopay',
                totalAmount: -7500,
                status: TransactionStatus.Pending,
                splits: [
                    {
                        id: 'demo-split-internet',
                        categoryId: KnownCategory.Internet,
                        memo: '1 Gbps fiber service',
                        amount: -7500
                    }
                ],
                checkNumber: null,
                importHash: 'demo-hash-internet',
                createdAt: nowIso,
                updatedAt: nowIso
            }
        ];

        await this.ledgerStore.addTransactions(transactions);

        // 7. Seed recurring schedules for 90-day cashflow projections
        const schedules: Array<IRecurringSchedule> = [
            {
                id: 'demo-sched-paycheck',
                accountId: 'demo-acct-checking',
                payee: payrollPayee.name,
                amount: 425000,
                type: ScheduleType.Paycheck,
                frequency: Frequency.Biweekly,
                paymentMethod: PaymentMethod.DirectDeposit,
                startDate: formatLocalIsoDate(today, -12),
                endDate: null,
                nextDueDate: formatLocalIsoDate(today, 2),
                lastOccurredDate: formatLocalIsoDate(today, -12),
                splits: [
                    {
                        id: 'demo-sched-split-gross',
                        categoryId: KnownCategory.GrossPay,
                        memo: 'Gross salary',
                        amount: 580000
                    },
                    {
                        id: 'demo-sched-split-fedtax',
                        categoryId: KnownCategory.FederalTax,
                        memo: 'Federal tax',
                        amount: -98000
                    },
                    {
                        id: 'demo-sched-split-401k',
                        categoryId: KnownCategory.FourOhOneK,
                        memo: '401(k)',
                        amount: -36000
                    },
                    {
                        id: 'demo-sched-split-health',
                        categoryId: KnownCategory.HealthInsurance,
                        memo: 'Health insurance',
                        amount: -21000
                    }
                ],
                memo: 'Bi-weekly direct deposit paycheck',
                autoPost: true,
                isActive: true
            },
            {
                id: 'demo-sched-mortgage',
                accountId: 'demo-acct-checking',
                payee: mortgagePayee.name,
                amount: 248500,
                type: ScheduleType.Debit,
                frequency: Frequency.Monthly,
                paymentMethod: PaymentMethod.DirectDebit,
                startDate: formatLocalIsoDate(today, -9),
                endDate: null,
                nextDueDate: formatLocalIsoDate(today, 21),
                lastOccurredDate: formatLocalIsoDate(today, -9),
                splits: [
                    {
                        id: 'demo-sched-split-mort',
                        categoryId: KnownCategory.RentMortgage,
                        memo: 'Monthly mortgage & escrow',
                        amount: 248500
                    }
                ],
                memo: 'Monthly residential mortgage draft',
                autoPost: true,
                isActive: true
            },
            {
                id: 'demo-sched-electric',
                accountId: 'demo-acct-checking',
                payee: electricPayee.name,
                amount: 14500,
                type: ScheduleType.Debit,
                frequency: Frequency.Monthly,
                paymentMethod: PaymentMethod.DirectDebit,
                startDate: formatLocalIsoDate(today, -5),
                endDate: null,
                nextDueDate: formatLocalIsoDate(today, 25),
                lastOccurredDate: formatLocalIsoDate(today, -5),
                splits: [
                    {
                        id: 'demo-sched-split-elec',
                        categoryId: KnownCategory.Electricity,
                        memo: 'Estimated monthly electric bill',
                        amount: 14500
                    }
                ],
                memo: 'Monthly Austin Energy utility bill',
                autoPost: false,
                isActive: true
            }
        ];

        for (const schedule of schedules) {
            await this.ledgerStore.addSchedule(schedule);
        }

        // 8. Finalize clean local-only demo flags (no dirty cloud flag, no auth error)
        this.ledgerStore.isDirty.set(false);
        this.ledgerStore.authError.set(false);
        this.ledgerStore.syncStatus.set('pending-local');
        this.isDemoMode.set(true);
    }

    /**
     * Tears down the in-memory demo ledger and clears Demo Mode state.
     */
    exitDemoSession(): void {
        this.ledgerStore.reset();
        this.isDemoMode.set(false);
    }

    private async createDetailedPayee(params: {
        name: string;
        city: string;
        state: string;
        defaultCategoryId: string;
        notes: string;
        nowIso: ISODateString;
    }): Promise<IPayee> {
        const created: IPayee = await this.ledgerStore.getOrCreatePayee(params.name);
        const enriched: IPayee = {
            ...created,
            city: params.city,
            state: params.state,
            defaultCategoryId: params.defaultCategoryId,
            notes: params.notes,
            updatedAt: params.nowIso
        };
        await this.ledgerStore.updatePayee(enriched);
        return enriched;
    }
}
