import { CommonModule } from '@angular/common';
import {
    ChangeDetectionStrategy,
    Component,
    effect,
    inject,
    Injectable,
    signal
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { DialogModule } from 'primeng/dialog';

import { environment } from '../../../../../environments/environment';
import { AppShellComponent } from '../../../../components/layout/app-shell/app-shell.component';
import * as GoogleDriveAdapter from '../../../../lib/storage/GoogleDriveAdapter';
import * as LocalPersistenceAdapter from '../../../../lib/storage/LocalPersistenceAdapter';
import * as SQLiteAdapter from '../../../../lib/storage/SQLiteAdapter';
import { AuthService } from '../../../../services/auth/auth.service';
import { LedgerStore } from '../../../../services/ledger-store/ledger.store';

export enum MaintenanceConfirmAction {
    FactoryReset = 'factory_reset',
    ForceWipeLocal = 'force_wipe_local',
    DeleteAccount = 'delete_account',
    DeletePayee = 'delete_payee',
    DeleteCategory = 'delete_category'
}

export interface IPendingMaintenanceConfirmation {
    action: MaintenanceConfirmAction;
    title: string;
    message: string;
    confirmLabel: string;
    targetId?: string;
}

@Injectable({ providedIn: 'root' })
export class DevMaintenanceStorageService {
    async factoryResetDrive(token: string): Promise<void> {
        return GoogleDriveAdapter.factoryResetDrive(token);
    }

    async clearLocalSnapshot(): Promise<void> {
        return LocalPersistenceAdapter.clearLocalSnapshot();
    }

    softDeleteAccount(id: string): void {
        SQLiteAdapter.softDeleteAccount(id);
    }

    deletePayee(id: string): void {
        SQLiteAdapter.deletePayee(id);
    }

    deleteCategory(id: string): void {
        SQLiteAdapter.deleteCategory(id);
    }
}

/**
 * Developer tool for environment-level data destruction and entity management.
 * Provides a "Nuclear Option" to wipe all data and a "Database Explorer" for inspection.
 */
@Component({
    selector: 'dev-maintenance',
    standalone: true,
    imports: [CommonModule, RouterLink, DialogModule, AppShellComponent],
    templateUrl: './dev-maintenance.component.html',
    styleUrls: ['./dev-maintenance.component.css'],
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class DevMaintenanceComponent {
    private readonly authService = inject(AuthService);
    private readonly storage = inject(DevMaintenanceStorageService);
    readonly ledgerStore = inject(LedgerStore);

    // UI State
    readonly isResetting = signal<boolean>(false);
    readonly resetSuccess = signal<boolean | null>(null);
    readonly wasPartial = signal<boolean>(false);
    readonly activeTab = signal<'accounts' | 'payees' | 'categories'>('accounts');
    readonly pendingConfirmation = signal<IPendingMaintenanceConfirmation | null>(null);
    readonly appEnv = environment.appEnv;

    constructor() {
        // Initialize store on entry if needed
        effect(() => {
            if (!this.ledgerStore.isInitialized()) {
                void this.ledgerStore.initialize();
            }
        });
    }

    // Actions — open in-app confirmation modal before running destructive operations
    handleFactoryReset(): void {
        this.pendingConfirmation.set({
            action: MaintenanceConfirmAction.FactoryReset,
            title: 'Confirm Factory Reset',
            message:
                'NUCLEAR OPTION: Are you absolutely sure? This will PERMANENTLY destroy all data in this environment (Google Drive & Local). This cannot be undone.',
            confirmLabel: 'Destroy All Data'
        });
    }

    handleForceWipeLocal(): void {
        this.pendingConfirmation.set({
            action: MaintenanceConfirmAction.ForceWipeLocal,
            title: 'Confirm Local Wipe',
            message:
                'EMERGENCY: Force wipe local data? This skips Google Drive and only clears this device.',
            confirmLabel: 'Wipe Local Device'
        });
    }

    handleDeleteAccount(id: string): void {
        this.pendingConfirmation.set({
            action: MaintenanceConfirmAction.DeleteAccount,
            title: 'Soft Delete Account',
            message: 'Soft delete this account from the local database?',
            confirmLabel: 'Soft Delete',
            targetId: id
        });
    }

    handleDeletePayee(id: string): void {
        this.pendingConfirmation.set({
            action: MaintenanceConfirmAction.DeletePayee,
            title: 'Delete Payee',
            message: 'Mark this payee as deleted?',
            confirmLabel: 'Delete Payee',
            targetId: id
        });
    }

    handleDeleteCategory(id: string): void {
        this.pendingConfirmation.set({
            action: MaintenanceConfirmAction.DeleteCategory,
            title: 'Delete Category',
            message: 'Mark this category as deleted?',
            confirmLabel: 'Delete Category',
            targetId: id
        });
    }

    cancelPendingAction(): void {
        this.pendingConfirmation.set(null);
    }

    async confirmPendingAction(): Promise<void> {
        const pending = this.pendingConfirmation();
        if (!pending) return;

        this.pendingConfirmation.set(null);

        switch (pending.action) {
            case MaintenanceConfirmAction.FactoryReset:
                await this.executeFactoryReset();
                break;
            case MaintenanceConfirmAction.ForceWipeLocal:
                await this.executeForceWipeLocal();
                break;
            case MaintenanceConfirmAction.DeleteAccount:
                if (pending.targetId) {
                    this.storage.softDeleteAccount(pending.targetId);
                    await this.ledgerStore.initialize();
                }
                break;
            case MaintenanceConfirmAction.DeletePayee:
                if (pending.targetId) {
                    this.storage.deletePayee(pending.targetId);
                    await this.ledgerStore.initialize();
                }
                break;
            case MaintenanceConfirmAction.DeleteCategory:
                if (pending.targetId) {
                    this.storage.deleteCategory(pending.targetId);
                    await this.ledgerStore.initialize();
                }
                break;
        }
    }

    refreshStore(): void {
        void this.ledgerStore.initialize();
    }

    private async executeFactoryReset(): Promise<void> {
        this.isResetting.set(true);
        this.resetSuccess.set(null);
        let cloudWipeFailed = false;

        try {
            // 1. Try to Wipe Drive if authenticated
            const token = this.authService.accessToken();
            if (token) {
                try {
                    await this.storage.factoryResetDrive(token);
                } catch (cloudError) {
                    console.warn(
                        '[Maintenance] Cloud wipe failed, proceeding with local wipe:',
                        cloudError
                    );
                    cloudWipeFailed = true;
                }
            } else {
                console.warn('[Maintenance] No access token found, skipping cloud wipe.');
                cloudWipeFailed = true;
            }

            // 2. Clear Local Cache (IndexedDB)
            await this.storage.clearLocalSnapshot();

            // 3. Reset In-Memory Store & SQLite
            this.ledgerStore.reset();

            this.resetSuccess.set(true);
            this.wasPartial.set(cloudWipeFailed);
        } catch (error) {
            console.error('Factory reset failed:', error);
            this.resetSuccess.set(false);
        } finally {
            this.isResetting.set(false);
        }
    }

    private async executeForceWipeLocal(): Promise<void> {
        this.isResetting.set(true);
        try {
            await this.storage.clearLocalSnapshot();
            this.ledgerStore.reset();
            this.resetSuccess.set(true);
        } catch (error) {
            console.error('Force wipe failed:', error);
            this.resetSuccess.set(false);
        } finally {
            this.isResetting.set(false);
        }
    }
}
