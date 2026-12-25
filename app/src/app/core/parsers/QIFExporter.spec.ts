import { describe, expect, it } from 'vitest';
import { AccountType, TransactionStatus, type IAccount, type ITransaction } from '../domain/types';
import { QIFExporter } from './QIFExporter';

describe('QIFExporter', () => {
    const baseAccount: IAccount = {
        id: 'acc-1',
        name: 'Primary Checking',
        type: AccountType.Checking,
        institutionName: 'Chase',
        clearedBalance: 100000,
        pendingBalance: 100000,
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        deletedAt: null
    };

    const baseTx: ITransaction = {
        id: 'tx-1',
        accountId: 'acc-1',
        payeeId: 'p-1',
        payee: 'Whole Foods',
        date: '2026-03-15',
        memo: 'Weekly groceries',
        totalAmount: -8550,
        status: TransactionStatus.Reconciled,
        checkNumber: null,
        importHash: 'h-1',
        splits: [
            {
                id: 's-1',
                categoryId: 'cat-groceries',
                memo: '',
                amount: -8550
            }
        ],
        createdAt: '2026-03-15T00:00:00Z',
        updatedAt: '2026-03-15T00:00:00Z'
    };

    it('emits category names when categoryMap is provided and emits CR/C* cleared codes', () => {
        const categoryMap = new Map<string, string>([['cat-groceries', 'Groceries']]);
        const clearedTx: ITransaction = {
            ...baseTx,
            id: 'tx-2',
            status: TransactionStatus.Cleared
        };
        const pendingTx: ITransaction = {
            ...baseTx,
            id: 'tx-3',
            status: TransactionStatus.Pending
        };

        const qif = QIFExporter.exportAccount(
            baseAccount,
            [baseTx, clearedTx, pendingTx],
            categoryMap
        );

        expect(qif).toContain('LGroceries');
        expect(qif).not.toContain('Lcat-groceries');
        expect(qif).toContain('CR\n');
        expect(qif).toContain('C*\n');
    });

    it('maps Mortgage to Mort and AutoLoan/PersonalLoan to Oth L', () => {
        const mortQif = QIFExporter.exportAccount(
            { ...baseAccount, type: AccountType.Mortgage },
            []
        );
        expect(mortQif).toContain('TMort');
        expect(mortQif).toContain('!Type:Mort');

        const autoQif = QIFExporter.exportAccount(
            { ...baseAccount, type: AccountType.AutoLoan },
            []
        );
        expect(autoQif).toContain('TOth L');
        expect(autoQif).toContain('!Type:Oth L');

        const personalQif = QIFExporter.exportAccount(
            { ...baseAccount, type: AccountType.PersonalLoan },
            []
        );
        expect(personalQif).toContain('TOth L');
        expect(personalQif).toContain('!Type:Oth L');
    });
});
