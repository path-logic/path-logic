import { describe, expect, it } from 'vitest';
import { Frequency, TransactionStatus, type ITransaction } from '../domain/types';
import { detectRecurringPatterns } from './RecurringDetector';

function makeTx(id: string, payee: string, date: string, amount: number): ITransaction {
    return {
        id,
        accountId: 'acc-1',
        payeeId: `p-${payee}`,
        payee,
        date,
        memo: '',
        totalAmount: amount,
        status: TransactionStatus.Cleared,
        checkNumber: null,
        importHash: `h-${id}`,
        splits: [],
        createdAt: `${date}T00:00:00Z`,
        updatedAt: `${date}T00:00:00Z`
    };
}

describe('RecurringDetector', () => {
    it('rounds median suggestedAmount to integer cents for even-length groups', () => {
        const txs: Array<ITransaction> = [
            makeTx('1', 'Utility Co', '2026-01-01', -10000),
            makeTx('2', 'Utility Co', '2026-02-01', -10001),
            makeTx('3', 'Utility Co', '2026-03-01', -10000),
            makeTx('4', 'Utility Co', '2026-04-01', -10001)
        ];

        const patterns = detectRecurringPatterns(txs);
        expect(patterns.length).toBe(1);
        expect(Number.isInteger(patterns[0]?.suggestedAmount)).toBe(true);
        expect(patterns[0]?.suggestedFrequency).toBe(Frequency.Monthly);
    });

    it('detects TwiceAMonth patterns', () => {
        const txs: Array<ITransaction> = [
            makeTx('1', 'Paycheck', '2026-01-01', 250000),
            makeTx('2', 'Paycheck', '2026-01-16', 250000),
            makeTx('3', 'Paycheck', '2026-02-01', 250000),
            makeTx('4', 'Paycheck', '2026-02-16', 250000)
        ];

        const patterns = detectRecurringPatterns(txs);
        expect(patterns.length).toBe(1);
        expect(patterns[0]?.suggestedFrequency).toBe(Frequency.TwiceAMonth);
    });

    it('detects Bimonthly patterns', () => {
        const txs: Array<ITransaction> = [
            makeTx('1', 'Water District', '2026-01-05', -8500),
            makeTx('2', 'Water District', '2026-03-07', -8500),
            makeTx('3', 'Water District', '2026-05-07', -8500),
            makeTx('4', 'Water District', '2026-07-07', -8500)
        ];

        const patterns = detectRecurringPatterns(txs);
        expect(patterns.length).toBe(1);
        expect(patterns[0]?.suggestedFrequency).toBe(Frequency.Bimonthly);
    });
});
