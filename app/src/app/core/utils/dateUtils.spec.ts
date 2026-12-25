import { describe, expect, it } from 'vitest';
import { formatLocaleDate, getLocalIsoDate } from './dateUtils';

describe('dateUtils', () => {
    describe('getLocalIsoDate', () => {
        it('formats local year, month, and day with zero padding', () => {
            const date = new Date(2026, 0, 5, 23, 59, 59); // Jan 5, 2026 23:59:59 local
            expect(getLocalIsoDate(date)).toBe('2026-01-05');
        });

        it('uses local calendar date rather than UTC date late in the evening', () => {
            const date = new Date(2026, 11, 31, 23, 30, 0); // Dec 31, 2026 23:30 local
            expect(getLocalIsoDate(date)).toBe('2026-12-31');
        });

        it('defaults to current local date in YYYY-MM-DD format', () => {
            const iso = getLocalIsoDate();
            expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        });
    });

    describe('formatLocaleDate', () => {
        it('formats YYYY-MM-DD in UTC without day shift', () => {
            expect(formatLocaleDate('2026-04-10', 'en-US')).toBe('April 10, 2026');
        });

        it('handles ISO timestamp strings gracefully', () => {
            expect(formatLocaleDate('2026-04-10T15:30:00.000Z', 'en-US')).toBe('April 10, 2026');
        });

        it('returns empty string for empty input', () => {
            expect(formatLocaleDate('')).toBe('');
        });
    });
});
