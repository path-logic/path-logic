import type { Signal, WritableSignal } from '@angular/core';
import { computed, effect, inject, Injectable, signal } from '@angular/core';

import {
    getAllUserSettings,
    getUserSetting,
    setUserSetting
} from '../../lib/storage/SQLiteAdapter';
import { LedgerStore } from '../ledger-store/ledger.store';

const LEGACY_LOCAL_STORAGE_SETTINGS_KEY = 'path_logic_user_settings';
const SCOPED_LOCAL_STORAGE_SETTINGS_PREFIX = 'path_logic_user_settings_';

/**
 * Setting keys that contain credentials or API secrets.
 * These MUST remain exclusively in memory (while unlocked) and inside
 * the encrypted SQLite `user_settings` table — NEVER in plaintext localStorage.
 */
const SENSITIVE_SETTING_KEYS: ReadonlySet<string> = new Set<string>([
    'geminiApiKey',
    'openaiApiKey',
    'anthropicApiKey',
    'aiApiKey'
]);

export function isSensitiveSettingKey(key: string): boolean {
    if (SENSITIVE_SETTING_KEYS.has(key)) {
        return true;
    }
    const lower = key.toLowerCase();
    return (
        lower.includes('apikey') ||
        lower.includes('api_key') ||
        lower.includes('secret') ||
        lower.includes('token') ||
        lower.includes('passphrase')
    );
}

function scopedStorageKey(userId: string): string {
    return `${SCOPED_LOCAL_STORAGE_SETTINGS_PREFIX}${userId}`;
}

/**
 * Angular signal-based user settings store.
 *
 * Security & Privacy model:
 * - Secrets (AI API keys, tokens, passphrases) are stored ONLY in the
 *   AES-256-GCM encrypted SQLite `user_settings` table and in-memory signals.
 * - Non-sensitive UI preferences (e.g. `primary_account_id`, `aiProvider`,
 *   `aiModel`) may be cached in `localStorage` scoped strictly by `userId`.
 * - Any legacy unscoped `path_logic_user_settings` key is purged automatically.
 */
@Injectable({ providedIn: 'root' })
export class UserSettingsStore {
    private readonly ledgerStore = inject(LedgerStore);

    private readonly activeUserId = signal<string | null>(null);

    readonly settings: WritableSignal<Record<string, string>> = signal<Record<string, string>>({});
    readonly isLoading: WritableSignal<boolean> = signal<boolean>(false);

    /** Primary/Hero account ID selected by the user. */
    readonly primaryAccountId: Signal<string | null> = computed(() => {
        const id = this.settings()['primary_account_id'];
        return id && id.trim().length > 0 ? id : null;
    });

    constructor() {
        this.purgeLegacyUnscopedStorage();

        effect(() => {
            const initialized =
                typeof this.ledgerStore.isInitialized === 'function'
                    ? this.ledgerStore.isInitialized()
                    : false;
            // Track dbRevision so reloading encrypted snapshots from IndexedDB refreshes settings
            const revision =
                typeof this.ledgerStore.dbRevision === 'function'
                    ? this.ledgerStore.dbRevision()
                    : 0;
            if (initialized || revision > 0) {
                try {
                    const userId = this.resolveUserId();
                    const dbSettings = getAllUserSettings();
                    const localSettings = userId ? this.readScopedNonSensitive(userId) : {};
                    const merged: Record<string, string> = {
                        ...localSettings,
                        ...dbSettings
                    };
                    this.settings.set(merged);

                    if (userId) {
                        this.writeScopedNonSensitive(userId, merged);
                    }

                    // Sync non-sensitive local preferences back into SQLite if missing
                    for (const [k, v] of Object.entries(localSettings)) {
                        if (!isSensitiveSettingKey(k) && dbSettings[k] === undefined && v) {
                            try {
                                setUserSetting(k, v);
                            } catch {
                                // Ignore if DB is not writable yet
                            }
                        }
                    }
                } catch (err: unknown) {
                    console.error('Failed to pre-load settings from DB:', err);
                }
            }
        });
    }

    /**
     * Associates the store with the currently signed-in Firebase UID and
     * hydrates any scoped non-sensitive UI preferences for that user.
     */
    setActiveUser(userId: string | null): void {
        this.activeUserId.set(userId);
        this.purgeLegacyUnscopedStorage();

        if (!userId) {
            this.settings.set({});
            return;
        }

        const localNonSensitive = this.readScopedNonSensitive(userId);
        this.settings.update(
            (current: Record<string, string>): Record<string, string> => ({
                ...localNonSensitive,
                ...current
            })
        );
    }

    getSetting(key: string, defaultValue?: string): string | undefined {
        const current: Record<string, string> = this.settings();
        if (current[key] !== undefined && current[key] !== '') return current[key];

        // Try encrypted SQLite DB
        try {
            const value: string | null = getUserSetting(key);
            if (value !== null && value !== '') {
                return value;
            }
        } catch {
            // Database might not be initialized yet on app startup
        }

        // Only allow localStorage fallback for non-sensitive UI settings scoped by userId
        if (!isSensitiveSettingKey(key)) {
            const userId = this.resolveUserId();
            if (userId) {
                const local = this.readScopedNonSensitive(userId);
                if (local[key] !== undefined && local[key] !== '') {
                    return local[key];
                }
            }
        }

        if (current[key] !== undefined) return current[key];
        return defaultValue;
    }

    async updateSetting(key: string, value: string): Promise<void> {
        const userId = this.resolveUserId();
        this.settings.update((s: Record<string, string>): Record<string, string> => {
            const next: Record<string, string> = {
                ...s,
                [key]: value
            };
            if (userId) {
                this.writeScopedNonSensitive(userId, next);
            }
            return next;
        });

        try {
            setUserSetting(key, value);
            await this.ledgerStore.commitToLocal();
        } catch (err: unknown) {
            console.error('Failed to update setting in DB:', err);
        }
    }

    /**
     * Sets or unsets the primary/hero account ID.
     * @param accountId The ID of the account to set as primary, or null to clear.
     */
    async setPrimaryAccountId(accountId: string | null): Promise<void> {
        await this.updateSetting('primary_account_id', accountId ?? '');
    }

    /**
     * Clears in-memory settings and removes cached browser storage on sign-out.
     */
    reset(userId?: string): void {
        const targetUid = userId ?? this.resolveUserId();
        this.settings.set({});
        this.activeUserId.set(null);
        this.purgeLegacyUnscopedStorage();

        if (typeof localStorage === 'undefined') return;
        try {
            if (targetUid) {
                localStorage.removeItem(scopedStorageKey(targetUid));
            } else {
                const keysToRemove: Array<string> = [];
                for (let i = 0; i < localStorage.length; i++) {
                    const key = localStorage.key(i);
                    if (key && key.startsWith(SCOPED_LOCAL_STORAGE_SETTINGS_PREFIX)) {
                        keysToRemove.push(key);
                    }
                }
                for (const key of keysToRemove) {
                    localStorage.removeItem(key);
                }
            }
        } catch {
            // Ignore storage errors on sign-out cleanup
        }
    }

    private resolveUserId(): string | null {
        return this.activeUserId() ?? this.ledgerStore.userId ?? null;
    }

    private filterNonSensitive(data: Record<string, string>): Record<string, string> {
        const safe: Record<string, string> = {};
        for (const [key, val] of Object.entries(data)) {
            if (!isSensitiveSettingKey(key)) {
                safe[key] = val;
            }
        }
        return safe;
    }

    private purgeLegacyUnscopedStorage(): void {
        if (typeof localStorage === 'undefined') return;
        try {
            localStorage.removeItem(LEGACY_LOCAL_STORAGE_SETTINGS_KEY);
        } catch {
            // Non-fatal
        }
    }

    private readScopedNonSensitive(userId: string): Record<string, string> {
        if (typeof localStorage === 'undefined') return {};
        try {
            const raw = localStorage.getItem(scopedStorageKey(userId));
            if (!raw) return {};
            const parsed: unknown = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                return this.filterNonSensitive(parsed as Record<string, string>);
            }
        } catch {
            // Ignore malformed storage
        }
        return {};
    }

    private writeScopedNonSensitive(userId: string, data: Record<string, string>): void {
        if (typeof localStorage === 'undefined') return;
        try {
            const safe = this.filterNonSensitive(data);
            localStorage.setItem(scopedStorageKey(userId), JSON.stringify(safe));
        } catch {
            // Ignore quota or storage errors
        }
    }
}
