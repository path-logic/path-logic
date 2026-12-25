import type { ISODateString } from '../domain/types';

export const GLOBAL_DATE_FORMAT = 'MM/dd/yyyy';

/**
 * Returns the local calendar date as an ISO 8601 date string (YYYY-MM-DD).
 * Unlike `date.toISOString().slice(0, 10)`, this uses local year/month/day
 * so late-evening local times never roll forward to tomorrow in UTC.
 */
export function getLocalIsoDate(date: Date = new Date()): ISODateString {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

/**
 * Formats an ISO date string (YYYY-MM-DD) into a locale-aware long format.
 * Example: '2026-04-10' -> 'April 10, 2026' (for en-US)
 */
export function formatLocaleDate(isoDate: string, locale: string = 'en-US'): string {
    if (!isoDate) return '';
    try {
        const date = new Date(isoDate.slice(0, 10) + 'T00:00:00Z');
        return new Intl.DateTimeFormat(locale, {
            dateStyle: 'long',
            timeZone: 'UTC'
        }).format(date);
    } catch {
        return isoDate;
    }
}
