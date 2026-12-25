import {
    computed,
    DestroyRef,
    effect,
    inject,
    Injectable,
    InjectionToken,
    signal
} from '@angular/core';
import { Router } from '@angular/router';
import type { User } from 'firebase/auth';
import {
    browserPopupRedirectResolver,
    GoogleAuthProvider,
    onAuthStateChanged,
    signInWithPopup,
    signOut
} from 'firebase/auth';

import { environment } from '../../../environments/environment';
import { GDRIVE_AUTH_ERROR_EVENT } from '../../lib/storage/errors';
import {
    clearLastDriveSyncTime,
    clearLocalSnapshot
} from '../../lib/storage/LocalPersistenceAdapter';
import { FirebaseService } from '../firebase/firebase.service';
import { LedgerStore } from '../ledger-store/ledger.store';
import { PostHogService } from '../posthog/posthog.service';
import { UserSettingsStore } from '../user-settings-store/user-settings.store';

export interface IAuthFirebaseOps {
    onAuthStateChanged: typeof onAuthStateChanged;
    signInWithPopup: typeof signInWithPopup;
    signOut: typeof signOut;
    credentialFromResult: typeof GoogleAuthProvider.credentialFromResult;
}

export interface IAuthLocalPersistenceOps {
    clearLocalSnapshot: typeof clearLocalSnapshot;
    clearLastDriveSyncTime: typeof clearLastDriveSyncTime;
}

export const AUTH_FIREBASE_OPS = new InjectionToken<IAuthFirebaseOps>('AUTH_FIREBASE_OPS', {
    providedIn: 'root',
    factory: (): IAuthFirebaseOps => ({
        onAuthStateChanged,
        signInWithPopup,
        signOut,
        credentialFromResult: GoogleAuthProvider.credentialFromResult
    })
});

export const AUTH_LOCAL_PERSISTENCE_OPS = new InjectionToken<IAuthLocalPersistenceOps>(
    'AUTH_LOCAL_PERSISTENCE_OPS',
    {
        providedIn: 'root',
        factory: (): IAuthLocalPersistenceOps => ({
            clearLocalSnapshot,
            clearLastDriveSyncTime
        })
    }
);

/** Storage key prefix for the session-scoped Google OAuth token. */
const TOKEN_KEY = (uid: string): string => `pl_gdtoken_${uid}`;

/** LocalStorage key prefixes written by AccountAugmentationService (cleared on sign-out). */
const ACCOUNT_AUGMENTATION_STORAGE_PREFIXES: ReadonlyArray<string> = [
    'path_logic_account_augmentation',
    'path_logic_account_intelligence'
];

/**
 * Google OAuth tokens last 60 minutes. We treat them as stale at 55 min
 * so we never attempt a Drive call with an expired token.
 */
const TOKEN_TTL_MS = 55 * 60 * 1000;

interface IStoredToken {
    token: string;
    expiresAt: number;
}

/**
 * AuthService wraps Firebase Authentication with Angular signals.
 *
 * ## Token Security
 *
 * Google OAuth tokens are kept in memory and mirrored ONLY to `sessionStorage`
 * (cleared when the tab closes or on sign-out) with a 55-minute TTL.
 * Plaintext tokens are never persisted in `localStorage`, and any legacy
 * `localStorage` token keys are actively purged.
 *
 * ## Auth Error Handling
 *
 * Listens for `GDRIVE_AUTH_ERROR_EVENT` so any 401/403 Drive API response
 * immediately clears the stale OAuth token and raises `LedgerStore.authError`
 * so the re-authentication banner displays right away.
 */
@Injectable({ providedIn: 'root' })
export class AuthService {
    private readonly firebase = inject(FirebaseService);
    private readonly firebaseOps = inject(AUTH_FIREBASE_OPS);
    private readonly localPersistenceOps = inject(AUTH_LOCAL_PERSISTENCE_OPS);
    private readonly router = inject(Router);
    private readonly posthogService = inject(PostHogService);
    private readonly ledgerStore = inject(LedgerStore);
    private readonly userSettingsStore = inject(UserSettingsStore);
    private readonly destroyRef = inject(DestroyRef);

    /** Internal Firebase user signal */
    private readonly _user = signal<User | null | undefined>(undefined);

    /** The current Firebase user (null = not logged in, undefined = still loading) */
    readonly currentUser = computed(() => this._user());

    /** Whether the user is currently logged in. */
    readonly isLoggedIn = computed((): boolean => environment.e2e === true || !!this.currentUser());

    /** True until onAuthStateChanged fires with a definitive value. */
    readonly isInitializing = signal<boolean>(!environment.e2e);

    /** The Google OAuth access token for Drive API calls. */
    readonly accessToken = signal<string | null>(null);

    /** The user's Firebase UID. */
    readonly userId = computed((): string | null => this.currentUser()?.uid ?? null);

    private readonly handleDriveAuthError = (): void => {
        const uid = this.userId();
        if (uid) {
            this.clearStoredToken(uid);
        }
        this.accessToken.set(null);
        this.ledgerStore.authError.set(true);
        this.ledgerStore.syncStatus.set('pending-local');
    };

    constructor() {
        if (typeof window !== 'undefined') {
            window.addEventListener(GDRIVE_AUTH_ERROR_EVENT, this.handleDriveAuthError);
            this.destroyRef.onDestroy(() => {
                window.removeEventListener(GDRIVE_AUTH_ERROR_EVENT, this.handleDriveAuthError);
            });
        }

        if (environment.e2e) {
            this._user.set({
                uid: 'e2e-user',
                email: 'e2e@example.com',
                displayName: 'E2E User'
            } as unknown as User);
            this.userSettingsStore.setActiveUser('e2e-user');
            return;
        }

        // Listen for auth state changes (fires immediately with cached state)
        this.firebaseOps.onAuthStateChanged(
            this.firebase.auth,
            (user: User | null): void => {
                this._user.set(user);
                this.isInitializing.set(false);

                if (user) {
                    this.userSettingsStore.setActiveUser(user.uid);
                    const cached = this.restoreStoredToken(user.uid);
                    if (cached) {
                        this.accessToken.set(cached);
                        console.info(
                            '[AuthService] Restored cached Google token from sessionStorage'
                        );
                    } else {
                        this.accessToken.set(null);
                        console.info(
                            '[AuthService] No valid session token — user must re-authenticate for Drive'
                        );
                    }
                } else {
                    this.accessToken.set(null);
                    this.userSettingsStore.setActiveUser(null);
                }
            },
            error => {
                console.error('[AuthService] Fatal error inside onAuthStateChanged:', error);
                this.isInitializing.set(false);
            }
        );

        // Navigate based on auth state
        effect((): void => {
            if (this.isInitializing()) return;
            const user = this._user();
            if (user === undefined) return;
            if (!user) {
                if (!this.router.url.startsWith('/sign-in')) {
                    void this.router.navigate(['/sign-in']);
                }
            } else if (this.router.url.startsWith('/sign-in')) {
                const urlTree = this.router.parseUrl(this.router.url);
                const returnUrl = urlTree.queryParams['returnUrl'] || '/';
                void this.router.navigateByUrl(returnUrl);
            }
        });
    }

    /**
     * Initiates Google sign-in via a popup window.
     */
    async signInWithGoogle(): Promise<void> {
        const provider = new GoogleAuthProvider();
        provider.addScope('https://www.googleapis.com/auth/drive.appdata');

        const result = await this.firebaseOps.signInWithPopup(
            this.firebase.auth,
            provider,
            browserPopupRedirectResolver
        );

        const credential = this.firebaseOps.credentialFromResult(result);
        if (credential?.accessToken) {
            this.accessToken.set(credential.accessToken);
            this.storeToken(result.user.uid, credential.accessToken);
            this.ledgerStore.authError.set(false);
            console.info('[AuthService] Popup sign-in complete, Drive token stored in session');
        }
        this.userSettingsStore.setActiveUser(result.user.uid);
        this.posthogService.posthog.identify(result.user.uid, {
            email: result.user.email ?? undefined,
            name: result.user.displayName ?? undefined
        });
        this.posthogService.posthog.capture('user_signed_in', { provider: 'google' });
    }

    /**
     * Signs out and scrubs all user-scoped local snapshots, sync timestamps,
     * OAuth tokens, in-memory ledger state, settings caches, and augmentation caches.
     */
    async signOut(): Promise<void> {
        this.posthogService.posthog.capture('user_signed_out');
        this.posthogService.posthog.reset();

        const uid = this.userId();
        if (uid) {
            this.clearStoredToken(uid);
        }

        try {
            await this.localPersistenceOps.clearLocalSnapshot(uid ?? undefined);
        } catch (err: unknown) {
            console.warn('[AuthService] Failed to clear local snapshot on sign-out:', err);
        }

        this.localPersistenceOps.clearLastDriveSyncTime(uid ?? undefined);
        this.ledgerStore.reset();
        this.userSettingsStore.reset(uid ?? undefined);
        this.clearAccountAugmentationCache();
        this.accessToken.set(null);

        await this.firebaseOps.signOut(this.firebase.auth);
        this._user.set(null);
    }

    // ── Session-scoped token persistence ─────────────────────────────────────

    private storeToken(uid: string, token: string): void {
        this.purgeLegacyLocalStorageToken(uid);
        if (typeof sessionStorage === 'undefined') return;
        try {
            const payload: IStoredToken = { token, expiresAt: Date.now() + TOKEN_TTL_MS };
            sessionStorage.setItem(TOKEN_KEY(uid), JSON.stringify(payload));
        } catch {
            // sessionStorage may be blocked — token still lives in memory signal
        }
    }

    private restoreStoredToken(uid: string): string | null {
        this.purgeLegacyLocalStorageToken(uid);
        if (typeof sessionStorage === 'undefined') return null;
        try {
            const raw = sessionStorage.getItem(TOKEN_KEY(uid));
            if (!raw) return null;
            const { token, expiresAt } = JSON.parse(raw) as IStoredToken;
            if (Date.now() >= expiresAt) {
                sessionStorage.removeItem(TOKEN_KEY(uid));
                return null;
            }
            return token;
        } catch {
            return null;
        }
    }

    private clearStoredToken(uid: string): void {
        this.purgeLegacyLocalStorageToken(uid);
        if (typeof sessionStorage === 'undefined') return;
        try {
            sessionStorage.removeItem(TOKEN_KEY(uid));
        } catch {
            // non-fatal
        }
    }

    private purgeLegacyLocalStorageToken(uid: string): void {
        if (typeof localStorage === 'undefined') return;
        try {
            localStorage.removeItem(TOKEN_KEY(uid));
        } catch {
            // non-fatal
        }
    }

    private clearAccountAugmentationCache(): void {
        if (typeof localStorage === 'undefined') return;
        try {
            const keysToRemove: Array<string> = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (
                    key &&
                    ACCOUNT_AUGMENTATION_STORAGE_PREFIXES.some(prefix => key.startsWith(prefix))
                ) {
                    keysToRemove.push(key);
                }
            }
            for (const key of keysToRemove) {
                localStorage.removeItem(key);
            }
        } catch {
            // non-fatal
        }
    }
}
