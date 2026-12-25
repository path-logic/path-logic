import { describe, expect, it } from 'vitest';
import {
    calculateMonthlyPayment,
    calculatePayoffDate,
    calculateTotalInterest
} from './loanCalculations';

describe('loanCalculations', () => {
    describe('calculateMonthlyPayment', () => {
        it('returns 0 when termMonths <= 0 or principal <= 0', () => {
            expect(calculateMonthlyPayment(1000000, 0.05, 0)).toBe(0);
            expect(calculateMonthlyPayment(1000000, 0.05, -12)).toBe(0);
            expect(calculateMonthlyPayment(0, 0.05, 60)).toBe(0);
            expect(calculateMonthlyPayment(-50000, 0, 12)).toBe(0);
        });

        it('calculates zero-interest payment accurately', () => {
            expect(calculateMonthlyPayment(120000, 0, 12)).toBe(10000);
        });

        it('calculates amortized monthly payment in cents', () => {
            // $100,000 at 6% APR for 360 months ≈ $599.55
            expect(calculateMonthlyPayment(10_000_000, 0.06, 360)).toBe(59955);
        });
    });

    describe('calculatePayoffDate', () => {
        it('returns YYYY-MM-DD honoring startDate', () => {
            // $1,200 balance at 0% with $100/mo = 12 months from 2026-01-15 -> 2027-01-15
            const payoff = calculatePayoffDate(-120000, 10000, 0, '2026-01-15');
            expect(payoff).toBe('2027-01-15');
        });

        it('guards zero-interest with monthlyPayment <= 0 without NaN or RangeError', () => {
            const payoff = calculatePayoffDate(-100000, 0, 0, '2026-01-15');
            expect(payoff).toBe('2076-01-15');
        });

        it('guards negative payment or payment below monthly interest', () => {
            // $100,000 at 12% APR ($1,000/mo interest) with $500/mo payment -> caps at 50 years
            const payoff = calculatePayoffDate(-10_000_000, 50000, 0.12, '2026-01-15');
            expect(payoff).toBe('2076-01-15');
        });

        it('avoids month-end overflow (Jan 31 + 1 month -> Feb 28)', () => {
            const payoff = calculatePayoffDate(-10000, 10000, 0, '2026-01-31');
            expect(payoff).toBe('2026-02-28');
        });

        it('returns startDate immediately if balance is 0', () => {
            expect(calculatePayoffDate(0, 50000, 0.05, '2026-03-10')).toBe('2026-03-10');
        });
    });

    describe('calculateTotalInterest', () => {
        it('computes total interest paid over life of loan', () => {
            expect(calculateTotalInterest(59955, 360, 10_000_000)).toBe(11_583_800);
        });
    });
});
