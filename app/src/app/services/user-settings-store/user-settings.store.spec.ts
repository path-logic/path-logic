import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LedgerStore } from '../ledger-store/ledger.store';
import { isSensitiveSettingKey, UserSettingsStore } from './user-settings.store';

describe('UserSettingsStore', () => {
    let store: UserSettingsStore;
    let mockLedgerStore: {
        isInitialized: ReturnType<typeof signal<boolean>>;
        dbRevision: ReturnType<typeof signal<number>>;
        userId: string | null;
        commitToLocal: ReturnType<typeof vi.fn>;
    };

    beforeEach(() => {
        localStorage.clear();

        mockLedgerStore = {
            isInitialized: signal(false),
            dbRevision: signal(0),
            userId: 'user-123',
            commitToLocal: vi.fn().mockResolvedValue(undefined)
        };

        TestBed.configureTestingModule({
            providers: [UserSettingsStore, { provide: LedgerStore, useValue: mockLedgerStore }]
        });

        store = TestBed.inject(UserSettingsStore);
    });

    afterEach(() => {
        localStorage.clear();
    });

    it('should initialize with empty settings and purge legacy unscoped localStorage key', () => {
        localStorage.setItem(
            'path_logic_user_settings',
            JSON.stringify({ geminiApiKey: 'AIzaSy-leaked' })
        );

        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [UserSettingsStore, { provide: LedgerStore, useValue: mockLedgerStore }]
        });
        const freshStore = TestBed.inject(UserSettingsStore);

        expect(freshStore.settings()).toEqual({});
        expect(freshStore.primaryAccountId()).toBeNull();
        expect(localStorage.getItem('path_logic_user_settings')).toBeNull();
    });

    it('should update and retrieve primary account id scoped by userId', async () => {
        await store.setPrimaryAccountId('acc-123');
        expect(store.primaryAccountId()).toBe('acc-123');
        expect(store.getSetting('primary_account_id')).toBe('acc-123');

        const rawScoped = localStorage.getItem('path_logic_user_settings_user-123');
        expect(rawScoped).not.toBeNull();
        expect(JSON.parse(rawScoped!)).toEqual({ primary_account_id: 'acc-123' });

        await store.setPrimaryAccountId(null);
        expect(store.primaryAccountId()).toBeNull();
    });

    it('never mirrors plaintext AI API keys into localStorage', async () => {
        await store.updateSetting('geminiApiKey', 'AIzaSySecretGeminiKey');
        await store.updateSetting('openaiApiKey', 'sk-secret-openai-key');
        await store.updateSetting('anthropicApiKey', 'sk-ant-secret-claude-key');
        await store.updateSetting('aiApiKey', 'sk-generic-secret');
        await store.updateSetting('aiProvider', 'anthropic');

        // Still readable in-memory while unlocked
        expect(store.getSetting('geminiApiKey')).toBe('AIzaSySecretGeminiKey');
        expect(store.getSetting('openaiApiKey')).toBe('sk-secret-openai-key');
        expect(store.getSetting('anthropicApiKey')).toBe('sk-ant-secret-claude-key');
        expect(store.getSetting('aiApiKey')).toBe('sk-generic-secret');
        expect(store.getSetting('aiProvider')).toBe('anthropic');

        // Strictly excluded from browser localStorage
        expect(localStorage.getItem('path_logic_user_settings')).toBeNull();
        const rawScoped = localStorage.getItem('path_logic_user_settings_user-123');
        expect(rawScoped).not.toBeNull();
        const parsed = JSON.parse(rawScoped!) as Record<string, string>;
        expect(parsed['aiProvider']).toBe('anthropic');
        expect(parsed['geminiApiKey']).toBeUndefined();
        expect(parsed['openaiApiKey']).toBeUndefined();
        expect(parsed['anthropicApiKey']).toBeUndefined();
        expect(parsed['aiApiKey']).toBeUndefined();
    });

    it('clears in-memory and scoped localStorage state on reset()', async () => {
        await store.setPrimaryAccountId('acc-999');
        await store.updateSetting('geminiApiKey', 'AIzaSySecret');

        store.reset('user-123');

        expect(store.settings()).toEqual({});
        expect(store.primaryAccountId()).toBeNull();
        expect(localStorage.getItem('path_logic_user_settings_user-123')).toBeNull();
        expect(localStorage.getItem('path_logic_user_settings')).toBeNull();
    });

    it('identifies sensitive setting keys accurately', () => {
        expect(isSensitiveSettingKey('geminiApiKey')).toBe(true);
        expect(isSensitiveSettingKey('openaiApiKey')).toBe(true);
        expect(isSensitiveSettingKey('anthropicApiKey')).toBe(true);
        expect(isSensitiveSettingKey('aiApiKey')).toBe(true);
        expect(isSensitiveSettingKey('custom_secret')).toBe(true);
        expect(isSensitiveSettingKey('primary_account_id')).toBe(false);
        expect(isSensitiveSettingKey('aiProvider')).toBe(false);
    });
});
