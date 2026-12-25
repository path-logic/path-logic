import {
    ScheduleType,
    type Cents,
    type IRecurringSchedule,
    type ISODateString,
    type ITransaction
} from '../domain/types';
import { RecurringEngine } from './RecurringEngine';

export enum ProjectedItemType {
    Pending = 'pending',
    Recurring = 'recurring'
}

export interface IProjectedItem {
    type: ProjectedItemType;
    description: string;
    amount: Cents;
    sourceId: string;
}

export interface IProjectionDataPoint {
    date: ISODateString;
    projectedBalance: Cents;
    delta: Cents; // Change from previous day
    items: Array<IProjectedItem>; // Transactions affecting this day
}

export type CashflowProjection = Array<IProjectionDataPoint>;

export interface IProjectionInputs {
    clearedBalance: Cents;
    pendingTransactions: Array<ITransaction>;
    recurringSchedules: Array<IRecurringSchedule>;
}

/**
 * Generates a forward-looking balance forecast.
 */
export function generateProjection(
    startDate: ISODateString,
    days: number,
    inputs: IProjectionInputs
): CashflowProjection {
    const { clearedBalance, pendingTransactions, recurringSchedules }: IProjectionInputs = inputs;
    const normalizedStart = startDate.slice(0, 10);

    const projection: CashflowProjection = new Array<IProjectionDataPoint>();
    let runningBalance: Cents = clearedBalance;

    // Include past-dated pending transactions (tx.date < startDate) in the starting balance
    for (const tx of pendingTransactions) {
        const txDate = tx.date.slice(0, 10);
        if (txDate < normalizedStart) {
            runningBalance += tx.totalAmount;
        }
    }

    for (let i: number = 0; i < days; i++) {
        const currentDate: ISODateString = addDays(normalizedStart, i);
        const items: Array<IProjectedItem> = new Array<IProjectedItem>();
        let dailyDelta: Cents = 0;

        // 1. Add pending transactions due on this date
        for (const tx of pendingTransactions) {
            if (tx.date.slice(0, 10) === currentDate) {
                dailyDelta += tx.totalAmount;
                items.push({
                    type: ProjectedItemType.Pending,
                    description: tx.payee,
                    amount: tx.totalAmount,
                    sourceId: tx.id
                } satisfies IProjectedItem);
            }
        }

        // 2. Add recurring items due on this date
        for (const schedule of recurringSchedules) {
            if (RecurringEngine.isDueOnDate(schedule, currentDate)) {
                const signedAmount: Cents =
                    schedule.type === ScheduleType.Debit
                        ? -Math.abs(schedule.amount)
                        : Math.abs(schedule.amount);
                dailyDelta += signedAmount;
                items.push({
                    type: ProjectedItemType.Recurring,
                    description: schedule.payee,
                    amount: signedAmount,
                    sourceId: schedule.id
                } satisfies IProjectedItem);
            }
        }

        runningBalance += dailyDelta;

        projection.push({
            date: currentDate,
            projectedBalance: runningBalance,
            delta: dailyDelta,
            items: items
        } satisfies IProjectionDataPoint);
    }

    return projection;
}

// === Helper Functions ===

function addDays(date: string, days: number): string {
    const d: Date = new Date(date + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().split('T')[0] || '';
}
