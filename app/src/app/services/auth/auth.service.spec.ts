import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GDRIVE_AUTH_ERROR_EVENT, notifyAuthFailure } from '../../lib/storage/errors';
import { FirebaseService } from '../firebase/firebase.service';
import { LedgerStore, type SyncStatus } from '../ledger-store/ledger.store';
import { PostHogService } from '../posthog/posthog.service';
import { UserSettingsStore } from '../user-settings-store/user-settings.store';
import { AUTH_FIREBASE_OPS, AUTH_LOCAL_PERSISTENCE_OPS, AuthService } from './auth.service';

describe('AuthService', () => {
    let authStateCallback: ((user: unknown) => void) | null = null;
    let mockOnAuthStateChanged: ReturnType<typeof vi.fn>;
    let mockSignInWithPopup: ReturnType<typeof vi.fn>;
    let mockSignOut: ReturnType<typeof vi.fn>;
    let mockCredentialFromResult: ReturnType<typeof vi.fn>;
    let mockClearLocalSnapshot: ReturnType<typeof vi.fn>;
    let mockClearLastDriveSyncTime: ReturnType<typeof vi.fn>;

    let mockLedgerStore: {
        authError: ReturnType<typeof signal<boolean>>;
        syncStatus: ReturnType<typeof signal<SyncStatus>>;
        reset: ReturnType<typeof vi.fn>;
    };
    let mockUserSettingsStore: {
        setActiveUser: ReturnType<typeof vi.fn>;
        reset: ReturnType<typeof vi.fn>;
    };
    let mockPostHogService: {
        posthog: {
            identify: ReturnType<typeof vi.fn>;
            capture: ReturnType<typeof vi.fn>;
            reset: ReturnType<typeof vi.fn>;
        };
    };

    beforeEach(() => {
        localStorage.clear();
        sessionStorage.clear();
        authStateCallback = null;

        mockOnAuthStateChanged = vi.fn((_auth, cb: (user: unknown) => void) => {
            authStateCallback = cb;
            return vi.fn();
        });
        mockSignInWithPopup = vi.fn();
        mockSignOut = vi.fn().mockResolvedValue(undefined);
        mockCredentialFromResult = vi.fn();
        mockClearLocalSnapshot = vi.fn().mockResolvedValue(undefined);
        mockClearLastDriveSyncTime = vi.fn();

        mockLedgerStore = {
            authError: signal<boolean>(false),
            syncStatus: signal<SyncStatus>('synced'),
            reset: vi.fn()
        };

        mockUserSettingsStore = {
            setActiveUser: vi.fn(),
            reset: vi.fn()
        };

        mockPostHogService = {
            posthog: {
                identify: vi.fn(),
                capture: vi.fn(),
                reset: vi.fn()
            }
        };

        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                AuthService,
                { provide: FirebaseService, useValue: { auth: {} } },
                {
                    provide: AUTH_FIREBASE_OPS,
                    useValue: {
                        onAuthStateChanged: mockOnAuthStateChanged,
                        signInWithPopup: mockSignInWithPopup,
                        signOut: mockSignOut,
                        credentialFromResult: mockCredentialFromResult
                    }
                },
                {
                    provide: AUTH_LOCAL_PERSISTENCE_OPS,
                    useValue: {
                        clearLocalSnapshot: mockClearLocalSnapshot,
                        clearLastDriveSyncTime: mockClearLastDriveSyncTime
                    }
                },
                { provide: LedgerStore, useValue: mockLedgerStore },
                { provide: UserSettingsStore, useValue: mockUserSettingsStore },
                { provide: PostHogService, useValue: mockPostHogService }
            ]
        });
    });

    afterEach(() => {
        localStorage.clear();
        sessionStorage.clear();
    });

    it('stores OAuth access token in sessionStorage only and purges legacy localStorage key', async () => {
        const uid = 'user-abc';
        localStorage.setItem(
            `pl_gdtoken_${uid}`,
            JSON.stringify({ token: 'legacy-token', expiresAt: Date.now() + 60_000 })
        );

        mockSignInWithPopup.mockResolvedValue({
            user: { uid, email: 'alex@example.com', displayName: 'Alex' }
        });
        mockCredentialFromResult.mockReturnValue({ accessToken: 'fresh-session-token' });

        const service = TestBed.inject(AuthService);
        await service.signInWithGoogle();

        expect(service.accessToken()).toBe('fresh-session-token');
        expect(sessionStorage.getItem(`pl_gdtoken_${uid}`)).toContain('fresh-session-token');
        expect(localStorage.getItem(`pl_gdtoken_${uid}`)).toBeNull();
    });

    it('restores valid token from sessionStorage and purges any legacy localStorage token', () => {
        const uid = 'user-restore';
        localStorage.setItem(
            `pl_gdtoken_${uid}`,
            JSON.stringify({ token: 'legacy-token', expiresAt: Date.now() + 60_000 })
        );
        sessionStorage.setItem(
            `pl_gdtoken_${uid}`,
            JSON.stringify({ token: 'session-token-123', expiresAt: Date.now() + 60_000 })
        );

        const service = TestBed.inject(AuthService);
        authStateCallback?.({ uid, email: 'restore@example.com' });

        expect(service.accessToken()).toBe('session-token-123');
        expect(localStorage.getItem(`pl_gdtoken_${uid}`)).toBeNull();
        expect(mockUserSettingsStore.setActiveUser).toHaveBeenCalledWith(uid);
    });

    it('clears stale token and sets authError immediately when GDRIVE_AUTH_ERROR_EVENT fires', () => {
        const uid = 'user-drive-err';
        sessionStorage.setItem(
            `pl_gdtoken_${uid}`,
            JSON.stringify({ token: 'stale-token', expiresAt: Date.now() + 60_000 })
        );

        const service = TestBed.inject(AuthService);
        authStateCallback?.({ uid, email: 'err@example.com' });
        expect(service.accessToken()).toBe('stale-token');

        notifyAuthFailure(401);

        expect(service.accessToken()).toBeNull();
        expect(sessionStorage.getItem(`pl_gdtoken_${uid}`)).toBeNull();
        expect(mockLedgerStore.authError()).toBe(true);
        expect(mockLedgerStore.syncStatus()).toBe('pending-local');
    });

    it('scrubs local snapshot, sync time, ledger, settings, tokens, and augmentation cache on signOut', async () => {
        const uid = 'user-signout';
        sessionStorage.setItem(
            `pl_gdtoken_${uid}`,
            JSON.stringify({ token: 'active-token', expiresAt: Date.now() + 60_000 })
        );
        localStorage.setItem('path_logic_account_augmentation_state_v1', '{"assessments":[]}');
        localStorage.setItem('path_logic_account_intelligence_cache', '{"stale":true}');

        const service = TestBed.inject(AuthService);
        authStateCallback?.({ uid, email: 'bye@example.com' });

        await service.signOut();

        expect(mockClearLocalSnapshot).toHaveBeenCalledWith(uid);
        expect(mockClearLastDriveSyncTime).toHaveBeenCalledWith(uid);
        expect(mockLedgerStore.reset).toHaveBeenCalled();
        expect(mockUserSettingsStore.reset).toHaveBeenCalledWith(uid);
        expect(sessionStorage.getItem(`pl_gdtoken_${uid}`)).toBeNull();
        expect(localStorage.getItem('path_logic_account_augmentation_state_v1')).toBeNull();
        expect(localStorage.getItem('path_logic_account_intelligence_cache')).toBeNull();
        expect(mockSignOut).toHaveBeenCalled();
        expect(service.accessToken()).toBeNull();
        expect(service.currentUser()).toBeNull();
    });

    it('unregisters GDRIVE_AUTH_ERROR_EVENT listener when destroyed', () => {
        const service = TestBed.inject(AuthService);
        expect(service).toBeTruthy();

        TestBed.resetTestingModule();
        mockLedgerStore.authError.set(false);
        window.dispatchEvent(new CustomEvent(GDRIVE_AUTH_ERROR_EVENT, { detail: { status: 401 } }));

        expect(mockLedgerStore.authError()).toBe(false);
    });
});
