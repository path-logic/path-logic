import { Frequency, type IRecurringSchedule, type ISODateString } from '../domain/types';

const MS_PER_DAY = 86_400_000;

function normalizeDate(raw: string): ISODateString {
    const part = raw.includes('T') ? (raw.split('T')[0] ?? raw) : raw;
    return part.slice(0, 10) as ISODateString;
}

function parseIsoParts(iso: ISODateString): { year: number; month: number; day: number } {
    const clean = normalizeDate(iso);
    const parts = clean.split('-').map(Number);
    return {
        year: parts[0] ?? 1970,
        month: parts[1] ?? 1,
        day: parts[2] ?? 1
    };
}

function toUtcEpochDay(year: number, month: number, day: number): number {
    return Math.floor(Date.UTC(year, month - 1, day) / MS_PER_DAY);
}

function daysInUtcMonth(year: number, month: number): number {
    return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function formatUtcDate(year: number, month: number, day: number): ISODateString {
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    return `${year}-${mm}-${dd}`;
}

export const RecurringEngine = {
    /**
     * Calculates the next due date after the provided target date.
     * Month-based frequencies anchor their day-of-month to `startDate` so
     * month-end schedules (e.g. Jan 31 -> Feb 28 -> Mar 31) never permanently drift.
     */
    calculateNextDueDate(
        startDate: ISODateString,
        frequency: Frequency,
        lastDueDate?: ISODateString
    ): ISODateString {
        const anchorDateString = normalizeDate(startDate);
        const baseDateString = normalizeDate(lastDueDate || startDate);
        const baseDate = new Date(baseDateString + 'T00:00:00Z');
        const anchorDay = parseIsoParts(anchorDateString).day;

        switch (frequency) {
            case Frequency.Daily:
                return this.addDays(baseDate, 1);
            case Frequency.Weekly:
                return this.addDays(baseDate, 7);
            case Frequency.Biweekly:
                return this.addDays(baseDate, 14);
            case Frequency.EveryFourWeeks:
                return this.addDays(baseDate, 28);
            case Frequency.Monthly:
                return this.addMonthsAnchored(baseDate, 1, anchorDay);
            case Frequency.TwiceAMonth:
                return this.calculateNextSemiMonthly(baseDate);
            case Frequency.Bimonthly:
                return this.addMonthsAnchored(baseDate, 2, anchorDay);
            case Frequency.Quarterly:
                return this.addMonthsAnchored(baseDate, 3, anchorDay);
            case Frequency.Yearly:
                return this.addMonthsAnchored(baseDate, 12, anchorDay);
            default:
                return baseDateString;
        }
    },

    /**
     * Determines if a schedule is due on a specific date in O(1) time,
     * anchoring month-based frequencies to `schedule.startDate`'s day-of-month.
     */
    isDueOnDate(schedule: IRecurringSchedule, targetDate: ISODateString): boolean {
        if (!schedule.isActive) return false;
        if (!Object.values(Frequency).includes(schedule.frequency as Frequency)) return false;

        const normStart = normalizeDate(schedule.startDate);
        const normTarget = normalizeDate(targetDate);
        const normEnd = schedule.endDate ? normalizeDate(schedule.endDate) : null;

        if (normTarget < normStart) return false;
        if (normEnd && normTarget > normEnd) return false;
        if (normTarget === normStart) return true;

        const start = parseIsoParts(normStart);
        const target = parseIsoParts(normTarget);

        switch (schedule.frequency) {
            case Frequency.Daily:
                return true;
            case Frequency.Weekly: {
                const diff =
                    toUtcEpochDay(target.year, target.month, target.day) -
                    toUtcEpochDay(start.year, start.month, start.day);
                return diff >= 0 && diff % 7 === 0;
            }
            case Frequency.Biweekly: {
                const diff =
                    toUtcEpochDay(target.year, target.month, target.day) -
                    toUtcEpochDay(start.year, start.month, start.day);
                return diff >= 0 && diff % 14 === 0;
            }
            case Frequency.EveryFourWeeks: {
                const diff =
                    toUtcEpochDay(target.year, target.month, target.day) -
                    toUtcEpochDay(start.year, start.month, start.day);
                return diff >= 0 && diff % 28 === 0;
            }
            case Frequency.TwiceAMonth:
                return target.day === 1 || target.day === 15;
            case Frequency.Monthly:
                return this.isMonthStepDue(start, target, 1);
            case Frequency.Bimonthly:
                return this.isMonthStepDue(start, target, 2);
            case Frequency.Quarterly:
                return this.isMonthStepDue(start, target, 3);
            case Frequency.Yearly:
                return this.isMonthStepDue(start, target, 12);
            default:
                return false;
        }
    },

    isMonthStepDue(
        start: { year: number; month: number; day: number },
        target: { year: number; month: number; day: number },
        stepMonths: number
    ): boolean {
        const monthDiff = (target.year - start.year) * 12 + (target.month - start.month);
        if (monthDiff < 0 || monthDiff % stepMonths !== 0) {
            return false;
        }
        const expectedDay = Math.min(start.day, daysInUtcMonth(target.year, target.month));
        return target.day === expectedDay;
    },

    /**
     * Calculates how many occurrences are between nextDueDate and today.
     */
    getOverdueCount(schedule: IRecurringSchedule, today: ISODateString): number {
        const normToday = normalizeDate(today);
        const normNextDue = normalizeDate(schedule.nextDueDate);
        if (!schedule.isActive || normNextDue > normToday) return 0;

        let count = 0;
        let checkDate = normNextDue;

        while (checkDate <= normToday) {
            count++;
            const next = this.calculateNextDueDate(
                schedule.startDate,
                schedule.frequency,
                checkDate
            );
            if (next <= checkDate) break;
            checkDate = next;

            // Safety break to prevent infinite loops in tests
            if (count > 1000) break;
        }

        return count;
    },

    addDays(date: Date, days: number): ISODateString {
        const result = new Date(date);
        result.setUTCDate(result.getUTCDate() + days);
        return result.toISOString().split('T')[0] as ISODateString;
    },

    addMonths(date: Date, months: number): ISODateString {
        return this.addMonthsAnchored(date, months, date.getUTCDate());
    },

    addMonthsAnchored(date: Date, months: number, anchorDay: number): ISODateString {
        const totalMonths = date.getUTCFullYear() * 12 + date.getUTCMonth() + months;
        const targetYear = Math.floor(totalMonths / 12);
        const targetMonth = (((totalMonths % 12) + 12) % 12) + 1;
        const clampedDay = Math.min(anchorDay, daysInUtcMonth(targetYear, targetMonth));
        return formatUtcDate(targetYear, targetMonth, clampedDay);
    },

    calculateNextSemiMonthly(date: Date): ISODateString {
        const day = date.getUTCDate();
        const result = new Date(date);

        if (day < 15) {
            // If before 15th, next is 15th of the same month
            result.setUTCDate(15);
        } else {
            // If 15th or later, next is 1st of next month (set date BEFORE month to avoid Jan 31 -> Mar 1 overflow)
            result.setUTCDate(1);
            result.setUTCMonth(result.getUTCMonth() + 1);
        }

        return result.toISOString().split('T')[0] as ISODateString;
    }
};
