import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    input,
    output,
    signal
} from '@angular/core';
import { FormsModule } from '@angular/forms';

export enum VaultPassphraseMode {
    Setup = 'setup',
    Unlock = 'unlock'
}

export enum PassphraseStrengthLevel {
    Empty = 'empty',
    Weak = 'weak',
    Fair = 'fair',
    Strong = 'strong'
}

const MIN_SETUP_PASSPHRASE_LENGTH = 8;
const RECOMMENDED_PASSPHRASE_LENGTH = 12;

export interface IPassphraseStrengthAssessment {
    level: PassphraseStrengthLevel;
    label: string;
    score: number;
    hint: string;
}

/**
 * Zero-knowledge v2 Vault Passphrase modal for setting up or unlocking
 * PBKDF2-HMAC-SHA256 (310,000 iterations) + AES-256-GCM encrypted SQLite vaults.
 *
 * The passphrase exists exclusively in browser memory and is never persisted.
 */
@Component({
    selector: 'app-vault-passphrase-dialog',
    standalone: true,
    imports: [FormsModule],
    templateUrl: './vault-passphrase-dialog.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class VaultPassphraseDialogComponent {
    readonly open = input<boolean>(false);
    readonly mode = input<VaultPassphraseMode>(VaultPassphraseMode.Unlock);
    readonly canSwitchMode = input<boolean>(false);
    readonly isSubmitting = input<boolean>(false);
    readonly errorMessage = input<string | null>(null);
    readonly userEmail = input<string | null>(null);

    readonly passphraseSubmitted = output<string>();
    readonly modeChanged = output<VaultPassphraseMode>();
    readonly signOutRequested = output();

    readonly VaultPassphraseMode = VaultPassphraseMode;
    readonly PassphraseStrengthLevel = PassphraseStrengthLevel;

    readonly passphrase = signal<string>('');
    readonly confirmPassphrase = signal<string>('');
    readonly showPassphrase = signal<boolean>(false);
    readonly showConfirmPassphrase = signal<boolean>(false);
    readonly validationError = signal<string | null>(null);

    readonly isSetupMode = computed<boolean>(() => this.mode() === VaultPassphraseMode.Setup);

    readonly strength = computed<IPassphraseStrengthAssessment>(() => {
        const value = this.passphrase();
        if (!value) {
            return {
                level: PassphraseStrengthLevel.Empty,
                label: 'Enter a passphrase',
                score: 0,
                hint: 'Use at least 12 characters mixing letters, numbers, and symbols.'
            };
        }

        let score = 0;
        if (value.length >= MIN_SETUP_PASSPHRASE_LENGTH) score += 1;
        if (value.length >= RECOMMENDED_PASSPHRASE_LENGTH) score += 1;
        if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score += 1;
        if (/\d/.test(value)) score += 1;
        if (/[^A-Za-z0-9]/.test(value)) score += 1;

        if (value.length < MIN_SETUP_PASSPHRASE_LENGTH || score <= 2) {
            return {
                level: PassphraseStrengthLevel.Weak,
                label: 'Weak',
                score: 1,
                hint: 'Add more length (12+ chars) and combine uppercase, numbers, or symbols.'
            };
        }
        if (score <= 3) {
            return {
                level: PassphraseStrengthLevel.Fair,
                label: 'Fair',
                score: 2,
                hint: 'Good start — adding length or a symbol makes offline brute-force harder.'
            };
        }
        return {
            level: PassphraseStrengthLevel.Strong,
            label: 'Strong',
            score: 3,
            hint: 'Strong vault passphrase. Store it safely in a password manager.'
        };
    });

    readonly displayedError = computed<string | null>(
        () => this.validationError() ?? this.errorMessage()
    );

    readonly canSubmit = computed<boolean>(() => {
        if (this.isSubmitting()) return false;
        const value = this.passphrase();
        if (value.length === 0) return false;
        if (this.isSetupMode()) {
            return (
                value.length >= MIN_SETUP_PASSPHRASE_LENGTH && value === this.confirmPassphrase()
            );
        }
        return true;
    });

    constructor() {
        // Clear local form fields whenever dialog closes or switches mode
        effect(() => {
            this.mode();
            const isOpen = this.open();
            if (!isOpen) {
                this.resetForm();
            } else {
                this.validationError.set(null);
            }
        });
    }

    onPassphraseInput(value: string): void {
        this.passphrase.set(value);
        this.validationError.set(null);
    }

    onConfirmPassphraseInput(value: string): void {
        this.confirmPassphrase.set(value);
        this.validationError.set(null);
    }

    toggleShowPassphrase(): void {
        this.showPassphrase.update(v => !v);
    }

    toggleShowConfirmPassphrase(): void {
        this.showConfirmPassphrase.update(v => !v);
    }

    switchMode(): void {
        const nextMode = this.isSetupMode()
            ? VaultPassphraseMode.Unlock
            : VaultPassphraseMode.Setup;
        this.resetForm();
        this.modeChanged.emit(nextMode);
    }

    onSignOut(): void {
        this.resetForm();
        this.signOutRequested.emit();
    }

    onSubmit(): void {
        if (this.isSubmitting()) return;

        const value = this.passphrase();
        if (!value) {
            this.validationError.set('Please enter your vault passphrase.');
            return;
        }

        if (this.isSetupMode()) {
            if (value.length < MIN_SETUP_PASSPHRASE_LENGTH) {
                this.validationError.set(
                    `Vault passphrase must be at least ${MIN_SETUP_PASSPHRASE_LENGTH} characters.`
                );
                return;
            }
            if (value !== this.confirmPassphrase()) {
                this.validationError.set('Passphrases do not match.');
                return;
            }
        }

        this.validationError.set(null);
        this.passphraseSubmitted.emit(value);
        this.passphrase.set('');
        this.confirmPassphrase.set('');
    }

    private resetForm(): void {
        this.passphrase.set('');
        this.confirmPassphrase.set('');
        this.showPassphrase.set(false);
        this.showConfirmPassphrase.set(false);
        this.validationError.set(null);
    }
}
