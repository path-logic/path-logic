import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { APP_VAULT_STORAGE_OPS, AppComponent } from './app.component';
import { VaultPassphraseMode } from './components/security/vault-passphrase-dialog/vault-passphrase-dialog.component';
import { encryptDatabase } from './lib/crypto/encryption';
import { AuthService } from './services/auth/auth.service';
import { BugSmasherService } from './services/bug-smasher/bug-smasher.service';
import { FaviconService } from './services/favicon/favicon.service';
import { LedgerStore } from './services/ledger-store/ledger.store';
import { PostHogService } from './services/posthog/posthog.service';
import { SyncService } from './services/sync/sync.service';
import { ThemeService } from './services/theme/theme.service';

describe('AppComponent', () => {
    const mockUser = signal<{ uid: string; email: string } | null>(null);
    const mockIsInitializing = signal<boolean>(false);
    const mockAccessToken = signal<string | null>(null);
    const mockIsLoggedIn = signal<boolean>(false);
    const mockVaultPassphrase = signal<string | null>(null);
    const mockIsDirty = signal<boolean>(false);
    const mockIsInitialized = signal<boolean>(false);
    const mockSyncError = signal<string | null>(null);

    const mockAuthService = {
        currentUser: mockUser,
        isInitializing: mockIsInitializing,
        accessToken: mockAccessToken,
        isLoggedIn: mockIsLoggedIn,
        signOut: vi.fn().mockResolvedValue(undefined)
    };

    const mockLedgerStore = {
        vaultPassphrase: mockVaultPassphrase,
        setVaultPassphrase: vi.fn((p: string | null) => mockVaultPassphrase.set(p)),
        isDirty: mockIsDirty,
        isInitialized: mockIsInitialized,
        syncError: mockSyncError,
        initialize: vi.fn().mockResolvedValue(undefined)
    };

    const mockSyncService = {
        initFromLocal: vi.fn().mockResolvedValue(true),
        syncFromDrive: vi.fn().mockResolvedValue(undefined),
        saveToDrive: vi.fn().mockResolvedValue(undefined)
    };

    const mockLoadLocalSnapshot = vi.fn();

    beforeEach(async () => {
        mockUser.set(null);
        mockIsInitializing.set(false);
        mockAccessToken.set(null);
        mockIsLoggedIn.set(false);
        mockVaultPassphrase.set(null);
        mockIsDirty.set(false);
        mockIsInitialized.set(false);
        mockSyncError.set(null);

        mockAuthService.signOut.mockClear();
        mockLedgerStore.setVaultPassphrase.mockClear();
        mockLedgerStore.initialize.mockClear();
        mockSyncService.initFromLocal.mockReset().mockResolvedValue(true);
        mockSyncService.syncFromDrive.mockReset().mockResolvedValue(undefined);
        mockSyncService.saveToDrive.mockReset().mockResolvedValue(undefined);
        mockLoadLocalSnapshot.mockReset().mockResolvedValue(null);

        await TestBed.configureTestingModule({
            imports: [AppComponent],
            providers: [
                provideRouter([]),
                {
                    provide: APP_VAULT_STORAGE_OPS,
                    useValue: { loadLocalSnapshot: mockLoadLocalSnapshot }
                },
                { provide: AuthService, useValue: mockAuthService },
                { provide: LedgerStore, useValue: mockLedgerStore },
                { provide: SyncService, useValue: mockSyncService },
                {
                    provide: PostHogService,
                    useValue: { init: vi.fn(), posthog: { capture: vi.fn() } }
                },
                {
                    provide: BugSmasherService,
                    useValue: { initialize: vi.fn().mockResolvedValue(undefined) }
                },
                {
                    provide: ThemeService,
                    useValue: { preference: signal('light'), resolvedTheme: signal('light') }
                },
                { provide: FaviconService, useValue: { updateFavicon: vi.fn() } }
            ]
        }).compileComponents();
    });

    it('should create the app with the correct title', () => {
        const fixture = TestBed.createComponent(AppComponent);
        const app = fixture.componentInstance;
        expect(app).toBeTruthy();
        expect(app.title).toEqual('Path Logic');
    });

    it('gates initializeApp on v2 vault passphrase and opens dialog when authenticated without passphrase', async () => {
        mockUser.set({ uid: 'uid-1', email: 'alex@example.com' });
        mockIsLoggedIn.set(true);

        const fixture = TestBed.createComponent(AppComponent);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(mockSyncService.initFromLocal).not.toHaveBeenCalled();
        expect(fixture.componentInstance.isVaultDialogOpen()).toBe(true);
        expect(fixture.componentInstance.vaultDialogMode()).toBe(VaultPassphraseMode.Setup);
    });

    it('reopens unlock dialog with error when wrong passphrase fails to decrypt local snapshot', async () => {
        const encrypted = await encryptDatabase(new Uint8Array([1, 2, 3, 4]), 'RealPassphrase#1');
        mockLoadLocalSnapshot.mockResolvedValue({
            encryptedData: encrypted,
            version: Date.now(),
            deviceId: 'dev-1'
        });

        mockUser.set({ uid: 'uid-2', email: 'alex@example.com' });
        mockIsLoggedIn.set(true);

        const fixture = TestBed.createComponent(AppComponent);
        fixture.detectChanges();
        await fixture.whenStable();

        await fixture.componentInstance.handleVaultPassphraseSubmitted('WrongPassphrase!');

        expect(mockVaultPassphrase()).toBeNull();
        expect(fixture.componentInstance.isVaultDialogOpen()).toBe(true);
        expect(fixture.componentInstance.vaultDialogMode()).toBe(VaultPassphraseMode.Unlock);
        expect(fixture.componentInstance.vaultDialogError()).toContain('Unable to decrypt vault');
        expect(mockSyncService.initFromLocal).not.toHaveBeenCalled();
    });

    it('resets initStarted when user signs out so signing back in re-runs initializeApp', async () => {
        mockUser.set({ uid: 'uid-3', email: 'alex@example.com' });
        mockIsLoggedIn.set(true);
        mockVaultPassphrase.set('ValidPassphrase#1');

        const fixture = TestBed.createComponent(AppComponent);
        fixture.detectChanges();
        await fixture.whenStable();

        expect(mockSyncService.initFromLocal).toHaveBeenCalledTimes(1);

        // Sign out
        mockUser.set(null);
        mockIsLoggedIn.set(false);
        mockVaultPassphrase.set(null);
        fixture.detectChanges();
        await fixture.whenStable();

        // Sign back in without reloading the page
        mockUser.set({ uid: 'uid-3', email: 'alex@example.com' });
        mockIsLoggedIn.set(true);
        mockVaultPassphrase.set('ValidPassphrase#1');
        fixture.detectChanges();
        await fixture.whenStable();

        expect(mockSyncService.initFromLocal).toHaveBeenCalledTimes(2);
    });

    it('renders syncing-new-device overlay while isSyncingNewDevice is true', async () => {
        let resolveSync!: () => void;
        mockSyncService.initFromLocal.mockResolvedValueOnce(false);
        mockSyncService.syncFromDrive.mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    resolveSync = resolve;
                })
        );

        mockUser.set({ uid: 'uid-new-device', email: 'alex@example.com' });
        mockIsLoggedIn.set(true);
        mockVaultPassphrase.set('ValidPassphrase#1');

        const fixture = TestBed.createComponent(AppComponent);
        fixture.detectChanges();
        await Promise.resolve();
        await Promise.resolve();
        fixture.detectChanges();

        const overlay = fixture.nativeElement.querySelector(
            '[data-testid="syncing-new-device-overlay"]'
        ) as HTMLElement | null;
        expect(overlay).not.toBeNull();
        expect(overlay?.textContent).toContain('Syncing your Ledger');

        resolveSync();
        await new Promise(resolve => setTimeout(resolve, 0));
        fixture.detectChanges();
        expect(fixture.componentInstance.isSyncingNewDevice()).toBe(false);
    });
});
