import { isPlatformBrowser } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    effect,
    inject,
    InjectionToken,
    PLATFORM_ID,
    signal
} from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router, RouterOutlet } from '@angular/router';

import { environment } from '../environments/environment';
import {
    VaultPassphraseDialogComponent,
    VaultPassphraseMode
} from './components/security/vault-passphrase-dialog/vault-passphrase-dialog.component';
import { CommandPaletteComponent } from './components/ui/command-palette/command-palette.component';
import { EnvBannerComponent } from './components/ui/env-banner/env-banner.component';
import { decryptDatabase, VaultCryptoError, VaultCryptoErrorCode } from './lib/crypto/encryption';
import { loadLocalSnapshot } from './lib/storage/LocalPersistenceAdapter';
import { AuthService } from './services/auth/auth.service';
import { BugSmasherService } from './services/bug-smasher/bug-smasher.service';
import { DemoModeService } from './services/demo-mode/demo-mode.service';
import { FaviconService } from './services/favicon/favicon.service';
import { LedgerStore } from './services/ledger-store/ledger.store';
import { PostHogService } from './services/posthog/posthog.service';
import { SyncService } from './services/sync/sync.service';
import { ThemeService } from './services/theme/theme.service';
import { UserSettingsStore } from './services/user-settings-store/user-settings.store';

/** How long after the last mutation before auto-saving to Drive. */
const AUTO_SAVE_DEBOUNCE_MS = 3_000;

export interface IAppVaultStorageOps {
    loadLocalSnapshot: typeof loadLocalSnapshot;
}

export const APP_VAULT_STORAGE_OPS = new InjectionToken<IAppVaultStorageOps>(
    'APP_VAULT_STORAGE_OPS',
    {
        providedIn: 'root',
        factory: (): IAppVaultStorageOps => ({
            loadLocalSnapshot
        })
    }
);

/**
 * Root application component.
 *
 * ## Local-First v2 Vault Startup Sequence
 *
 *   1. Firebase resolves onAuthStateChanged → currentUser() set.
 *      AuthService restores any session-scoped Google OAuth token.
 *
 *   2. Vault Unlock Gate (non-E2E, non-demo):
 *      Before decrypting local IndexedDB or syncing Drive, if
 *      `ledgerStore.vaultPassphrase()` is not set, the VaultPassphraseDialog
 *      prompts the user to create (first time) or enter (existing vault)
 *      their zero-knowledge v2 passphrase.
 *
 *   3. initializeApp() runs once per signed-in unlocked session (guarded by
 *      `initStarted`, which resets on sign-out so re-login re-initializes cleanly):
 *
 *      a. SyncService.initFromLocal(userId)
 *         → Loads IndexedDB snapshot instantly (<200ms)
 *         → Returns false if this is a new device (no local data)
 *
 *      b. SyncService.syncFromDrive()
 *         → If local data existed: background sync
 *         → If new device: awaited — shows "Syncing your Ledger" overlay until done
 */
@Component({
    imports: [
        RouterOutlet,
        EnvBannerComponent,
        CommandPaletteComponent,
        VaultPassphraseDialogComponent
    ],
    selector: 'root',
    template: `
        <env-banner />
        @if (isSyncingNewDevice()) {
            <div
                role="status"
                aria-live="polite"
                data-testid="syncing-new-device-overlay"
                class="fixed inset-0 z-[1150] bg-surface-50/95 backdrop-blur-md flex flex-col items-center justify-center p-8 text-center"
            >
                <div class="max-w-sm w-full space-y-4">
                    <div
                        class="mx-auto w-14 h-14 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center"
                    >
                        <i
                            class="pi pi-spin pi-spinner text-2xl text-primary"
                            aria-hidden="true"
                        ></i>
                    </div>
                    <h2 class="text-lg font-black uppercase tracking-wider text-surface-800">
                        Syncing your Ledger
                    </h2>
                    <p class="text-xs text-surface-600">
                        Downloading and decrypting your encrypted vault from Google Drive...
                    </p>
                </div>
            </div>
        }
        <app-vault-passphrase-dialog
            [open]="isVaultDialogOpen()"
            [mode]="vaultDialogMode()"
            [canSwitchMode]="canSwitchVaultMode()"
            [isSubmitting]="isVaultUnlocking()"
            [errorMessage]="vaultDialogError()"
            [userEmail]="authService.currentUser()?.email ?? null"
            (passphraseSubmitted)="handleVaultPassphraseSubmitted($event)"
            (modeChanged)="handleVaultModeChange($event)"
            (signOutRequested)="handleVaultSignOut()"
        />
        <router-outlet />
        <app-command-palette />
    `,
    styles: `
        :host {
            display: block;
            min-height: 100vh;
        }
    `,
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class AppComponent {
    readonly title = 'Path Logic';

    readonly authService = inject(AuthService);
    private readonly vaultStorageOps = inject(APP_VAULT_STORAGE_OPS);
    private readonly router = inject(Router);
    private readonly syncService = inject(SyncService);
    private readonly ledgerStore = inject(LedgerStore);
    private readonly demoModeService = inject(DemoModeService);
    private readonly userSettingsStore = inject(UserSettingsStore);
    private readonly posthogService = inject(PostHogService);
    private readonly bugSmasherService = inject(BugSmasherService);
    private readonly platformId = inject(PLATFORM_ID);
    private readonly destroyRef = inject(DestroyRef);

    /** True while waiting for Drive data on a new device (no local snapshot). */
    readonly isSyncingNewDevice = signal<boolean>(false);

    /** Clean v2 Vault Passphrase dialog state. */
    readonly isVaultDialogOpen = signal<boolean>(false);
    readonly vaultDialogMode = signal<VaultPassphraseMode>(VaultPassphraseMode.Unlock);
    readonly canSwitchVaultMode = signal<boolean>(false);
    readonly isVaultUnlocking = signal<boolean>(false);
    readonly vaultDialogError = signal<string | null>(null);

    private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
    private initStarted = false;
    private vaultPromptCheckedForUid: string | null = null;

    constructor() {
        // Initialize theme before first paint — reads OS/saved preference and
        // sets data-theme on <html>, activating the CSS custom property system.
        inject(ThemeService);

        // Initialize dynamic favicon based on active theme and environment
        inject(FaviconService);

        // Set document title — include env label on non-production builds
        const titleService = inject(Title);
        const isProd = environment.production || environment.appEnv === 'production';
        titleService.setTitle(
            isProd ? 'Path Logic' : `[${environment.appEnv.toUpperCase()}] Path Logic`
        );

        if (isPlatformBrowser(this.platformId) && environment.posthogKey) {
            this.posthogService.init(environment.posthogKey, {
                api_host: environment.posthogHost || 'https://us.i.posthog.com',
                ui_host: 'https://us.posthog.com',
                capture_exceptions: true
            });
        }

        if (isPlatformBrowser(this.platformId)) {
            void this.bugSmasherService.initialize();
        }

        // ── Local-First startup: Firebase confirmed → v2 Vault Unlock → IndexedDB → Drive sync ──
        effect(() => {
            const isInitializing = this.authService.isInitializing();
            const user = this.authService.currentUser();
            const passphrase =
                typeof this.ledgerStore.vaultPassphrase === 'function'
                    ? this.ledgerStore.vaultPassphrase()
                    : null;

            if (isInitializing) return;

            if (!user) {
                // Reset startup flags when user signs out so re-login re-initializes cleanly
                this.initStarted = false;
                this.vaultPromptCheckedForUid = null;
                this.isVaultDialogOpen.set(false);
                this.vaultDialogError.set(null);
                this.isVaultUnlocking.set(false);
                this.isSyncingNewDevice.set(false);
                if (!this.isDemoMode()) {
                    this.userSettingsStore.setActiveUser?.(null);
                }
                return;
            }

            this.userSettingsStore.setActiveUser?.(user.uid);

            if (environment.e2e) {
                if (this.initStarted) return;
                this.initStarted = true;
                // Seed an ephemeral test passphrase so E2E exercises real v2 IndexedDB encryption & reload persistence
                this.ledgerStore.setVaultPassphrase('e2e-test-passphrase');
                this.syncService
                    .initFromLocal('e2e-user')
                    .then((loaded: boolean) => {
                        if (!loaded) {
                            return this.ledgerStore.initialize();
                        }
                        return;
                    })
                    .catch((e: unknown) => {
                        console.error('[AppComponent] E2E DB init failed:', e);
                        this.ledgerStore.initialize().catch(console.error);
                    });
                return;
            }

            if (this.isDemoMode()) {
                return;
            }

            // Gate decryption and sync on v2 vault passphrase
            if (!passphrase) {
                if (this.vaultPromptCheckedForUid !== user.uid) {
                    this.vaultPromptCheckedForUid = user.uid;
                    void this.openVaultPromptForUser(user.uid);
                }
                return;
            }

            this.isVaultDialogOpen.set(false);
            if (this.initStarted) return;
            this.initStarted = true;

            this.initializeApp(user.uid);
        });

        // ── Auto-save: push dirty local state to Drive in the background ──────
        effect(() => {
            const isDirty = this.ledgerStore.isDirty();
            const hasToken = !!this.authService.accessToken();
            const isLoggedIn = this.authService.isLoggedIn();
            const hasPassphrase =
                typeof this.ledgerStore.vaultPassphrase === 'function' &&
                !!this.ledgerStore.vaultPassphrase();

            if (
                !isDirty ||
                !isLoggedIn ||
                !hasToken ||
                !hasPassphrase ||
                environment.e2e ||
                this.isDemoMode()
            )
                return;

            if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer);

            this.autoSaveTimer = setTimeout(() => {
                this.autoSaveTimer = null;
                this.syncService.saveToDrive().catch((e: unknown) => {
                    console.error('[AppComponent] Auto-save to Drive failed:', e);
                });
            }, AUTO_SAVE_DEBOUNCE_MS);
        });

        this.destroyRef.onDestroy(() => {
            if (this.autoSaveTimer !== null) clearTimeout(this.autoSaveTimer);
        });
    }

    handleVaultModeChange(mode: VaultPassphraseMode): void {
        this.vaultDialogMode.set(mode);
        this.vaultDialogError.set(null);
    }

    async handleVaultSignOut(): Promise<void> {
        this.isVaultDialogOpen.set(false);
        this.vaultDialogError.set(null);
        await this.authService.signOut();
    }

    async handleVaultPassphraseSubmitted(passphrase: string): Promise<void> {
        const user = this.authService.currentUser();
        if (!user) return;

        this.isVaultUnlocking.set(true);
        this.vaultDialogError.set(null);

        try {
            const snapshot = await this.vaultStorageOps.loadLocalSnapshot(user.uid);
            if (snapshot) {
                // Verify passphrase before unlocking the session
                await decryptDatabase(snapshot.encryptedData, passphrase);
            }

            this.ledgerStore.setVaultPassphrase(passphrase);
            this.isVaultDialogOpen.set(false);
        } catch (err: unknown) {
            this.ledgerStore.setVaultPassphrase(null);
            this.vaultDialogMode.set(VaultPassphraseMode.Unlock);
            if (
                err instanceof VaultCryptoError &&
                (err.code === VaultCryptoErrorCode.DecryptionFailed ||
                    err.code === VaultCryptoErrorCode.InvalidFormat)
            ) {
                this.vaultDialogError.set(err.message);
            } else {
                this.vaultDialogError.set(
                    'Unable to decrypt vault. Verify your passphrase and try again.'
                );
            }
        } finally {
            this.isVaultUnlocking.set(false);
        }
    }

    private async openVaultPromptForUser(userId: string): Promise<void> {
        try {
            const snapshot = await this.vaultStorageOps.loadLocalSnapshot(userId);
            if (snapshot) {
                this.vaultDialogMode.set(VaultPassphraseMode.Unlock);
                this.canSwitchVaultMode.set(false);
            } else {
                this.vaultDialogMode.set(VaultPassphraseMode.Setup);
                this.canSwitchVaultMode.set(true);
            }
        } catch (err: unknown) {
            console.warn('[AppComponent] Unable to inspect local snapshot for vault prompt:', err);
            this.vaultDialogMode.set(VaultPassphraseMode.Unlock);
            this.canSwitchVaultMode.set(true);
        }
        this.vaultDialogError.set(null);
        this.isVaultDialogOpen.set(true);
    }

    private isDemoMode(): boolean {
        return this.demoModeService.isDemoMode() || this.router.url.startsWith('/demo');
    }

    private reopenVaultOnCryptoFailure(message: string): void {
        this.initStarted = false;
        this.ledgerStore.setVaultPassphrase(null);
        this.vaultDialogMode.set(VaultPassphraseMode.Unlock);
        this.canSwitchVaultMode.set(false);
        this.vaultDialogError.set(message);
        this.isVaultDialogOpen.set(true);
    }

    /**
     * Local-first initialization:
     *   1. Load from IndexedDB (instant)
     *   2. Sync with Drive in the background
     *
     * If no local data exists (new device), step 2 blocks the UI with
     * a "Syncing your Ledger" screen until Drive data is downloaded.
     */
    private initializeApp(userId: string): void {
        this.syncService
            .initFromLocal(userId)
            .then(async (hasLocalData: boolean) => {
                if (!hasLocalData) {
                    // New device — attempt to load from Drive.
                    // Race against a hard timeout so a stale token or network
                    // issue never permanently hangs the UI.
                    this.isSyncingNewDevice.set(true);
                    const SYNC_TIMEOUT_MS = 15_000;
                    const timeoutPromise = new Promise<void>(resolve =>
                        setTimeout(() => {
                            console.warn(
                                `[AppComponent] Drive sync timed out after ${SYNC_TIMEOUT_MS}ms — falling through to local-only mode.`
                            );
                            resolve();
                        }, SYNC_TIMEOUT_MS)
                    );
                    try {
                        await Promise.race([this.syncService.syncFromDrive(), timeoutPromise]);
                    } catch (syncErr: unknown) {
                        if (
                            syncErr instanceof VaultCryptoError &&
                            syncErr.code === VaultCryptoErrorCode.DecryptionFailed
                        ) {
                            this.reopenVaultOnCryptoFailure(syncErr.message);
                            return;
                        }
                        throw syncErr;
                    } finally {
                        this.isSyncingNewDevice.set(false);
                    }

                    // Handle cases where SyncService captured a VaultCryptoError into syncError
                    const syncErrMsg = this.ledgerStore.syncError();
                    if (
                        syncErrMsg &&
                        syncErrMsg.toLowerCase().includes('unable to decrypt vault')
                    ) {
                        this.reopenVaultOnCryptoFailure(syncErrMsg);
                        return;
                    }

                    // Ensure DB is initialized even if sync failed or timed out
                    if (!this.ledgerStore.isInitialized()) {
                        await this.ledgerStore.initialize();
                    }
                } else {
                    // App is immediately usable — sync Drive in the background
                    this.syncService.syncFromDrive().catch((e: unknown) => {
                        if (
                            e instanceof VaultCryptoError &&
                            e.code === VaultCryptoErrorCode.DecryptionFailed
                        ) {
                            this.reopenVaultOnCryptoFailure(e.message);
                            return;
                        }
                        console.error('[AppComponent] Background Drive sync failed:', e);
                    });
                }
            })
            .catch((e: unknown) => {
                if (
                    e instanceof VaultCryptoError &&
                    e.code === VaultCryptoErrorCode.DecryptionFailed
                ) {
                    this.reopenVaultOnCryptoFailure(e.message);
                    return;
                }
                console.error('[AppComponent] initFromLocal failed:', e);
                // Last resort: ensure app is at least initialized
                this.ledgerStore.initialize().catch(console.error);
            });
    }
}
