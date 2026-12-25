import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    PassphraseStrengthLevel,
    VaultPassphraseDialogComponent,
    VaultPassphraseMode
} from './vault-passphrase-dialog.component';

describe('VaultPassphraseDialogComponent', () => {
    let fixture: ComponentFixture<VaultPassphraseDialogComponent>;
    let component: VaultPassphraseDialogComponent;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [VaultPassphraseDialogComponent]
        }).compileComponents();

        fixture = TestBed.createComponent(VaultPassphraseDialogComponent);
        component = fixture.componentInstance;
    });

    it('renders nothing when open is false', () => {
        fixture.componentRef.setInput('open', false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('[data-testid="vault-passphrase-dialog"]')
        ).toBeNull();
    });

    it('renders unlock mode with error feedback and emits passphraseSubmitted', () => {
        const submittedSpy = vi.fn();
        component.passphraseSubmitted.subscribe(submittedSpy);

        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Unlock);
        fixture.componentRef.setInput('userEmail', 'user@example.com');
        fixture.componentRef.setInput(
            'errorMessage',
            'Unable to decrypt vault. Verify your passphrase and try again.'
        );
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(el.textContent).toContain('Unlock Your Encrypted Vault');
        expect(el.textContent).toContain('user@example.com');
        expect(el.querySelector('[data-testid="vault-error-banner"]')?.textContent).toContain(
            'Unable to decrypt vault'
        );

        component.onPassphraseInput('MySecretPassphrase!2026');
        fixture.detectChanges();
        component.onSubmit();

        expect(submittedSpy).toHaveBeenCalledWith('MySecretPassphrase!2026');
        // Passphrase input is cleared after submit for memory hygiene
        expect(component.passphrase()).toBe('');
    });

    it('validates minimum length and confirmation match in setup mode', () => {
        const submittedSpy = vi.fn();
        component.passphraseSubmitted.subscribe(submittedSpy);

        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Setup);
        fixture.detectChanges();

        const el = fixture.nativeElement as HTMLElement;
        expect(el.textContent).toContain('Create Your Vault Passphrase');
        expect(el.textContent).toContain('never stored or transmitted');

        // Too short
        component.onPassphraseInput('short');
        component.onConfirmPassphraseInput('short');
        component.onSubmit();
        expect(submittedSpy).not.toHaveBeenCalled();
        expect(component.validationError()).toContain('at least 8 characters');

        // Mismatch
        component.onPassphraseInput('CorrectHorse1!');
        component.onConfirmPassphraseInput('DifferentHorse1!');
        component.onSubmit();
        expect(submittedSpy).not.toHaveBeenCalled();
        expect(component.validationError()).toContain('do not match');

        // Valid strong match
        component.onPassphraseInput('CorrectHorseBattery9!');
        component.onConfirmPassphraseInput('CorrectHorseBattery9!');
        expect(component.strength().level).toBe(PassphraseStrengthLevel.Strong);
        expect(component.canSubmit()).toBe(true);

        component.onSubmit();
        expect(submittedSpy).toHaveBeenCalledWith('CorrectHorseBattery9!');
    });

    it('evaluates passphrase strength accurately', () => {
        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Setup);
        fixture.detectChanges();

        expect(component.strength().level).toBe(PassphraseStrengthLevel.Empty);

        component.onPassphraseInput('abc');
        expect(component.strength().level).toBe(PassphraseStrengthLevel.Weak);

        component.onPassphraseInput('lowercase123');
        expect(component.strength().level).toBe(PassphraseStrengthLevel.Fair);

        component.onPassphraseInput('StrongVault#2026');
        expect(component.strength().level).toBe(PassphraseStrengthLevel.Strong);
    });

    it('emits signOutRequested and modeChanged when user clicks footer controls', () => {
        const signOutSpy = vi.fn();
        const modeSpy = vi.fn();
        component.signOutRequested.subscribe(signOutSpy);
        component.modeChanged.subscribe(modeSpy);

        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Setup);
        fixture.componentRef.setInput('canSwitchMode', true);
        fixture.detectChanges();

        const switchBtn = fixture.nativeElement.querySelector(
            '[data-testid="vault-switch-mode-btn"]'
        ) as HTMLButtonElement;
        expect(switchBtn).not.toBeNull();
        switchBtn.click();
        expect(modeSpy).toHaveBeenCalledWith(VaultPassphraseMode.Unlock);

        const signOutBtn = fixture.nativeElement.querySelector(
            '[data-testid="vault-signout-btn"]'
        ) as HTMLButtonElement;
        expect(signOutBtn).not.toBeNull();
        signOutBtn.click();
        expect(signOutSpy).toHaveBeenCalled();
    });

    it('toggles passphrase visibility flags cleanly', () => {
        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Setup);
        fixture.detectChanges();

        expect(component.showPassphrase()).toBe(false);
        component.toggleShowPassphrase();
        expect(component.showPassphrase()).toBe(true);

        expect(component.showConfirmPassphrase()).toBe(false);
        component.toggleShowConfirmPassphrase();
        expect(component.showConfirmPassphrase()).toBe(true);
    });
});
