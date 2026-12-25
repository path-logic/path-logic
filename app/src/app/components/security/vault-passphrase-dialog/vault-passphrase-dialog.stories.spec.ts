import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
    VaultPassphraseDialogComponent,
    VaultPassphraseMode
} from './vault-passphrase-dialog.component';
import {
    FirstTimeSetup,
    UnlockingInProgress,
    UnlockVault,
    UnlockWithError
} from './vault-passphrase-dialog.component.stories';

describe('VaultPassphraseDialogComponent (Storybook Stories)', () => {
    let fixture: ComponentFixture<VaultPassphraseDialogComponent>;

    beforeEach(async () => {
        await TestBed.configureTestingModule({
            imports: [VaultPassphraseDialogComponent]
        }).compileComponents();

        fixture = TestBed.createComponent(VaultPassphraseDialogComponent);
    });

    it('executes UnlockVault story interaction test', async () => {
        const submittedSpy = vi.fn();
        fixture.componentInstance.passphraseSubmitted.subscribe(submittedSpy);

        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Unlock);
        fixture.componentRef.setInput('userEmail', 'alex.mercer@pathlogic.io');
        fixture.detectChanges();

        await UnlockVault.play?.({ canvasElement: fixture.nativeElement } as never);
        expect(submittedSpy).toHaveBeenCalledWith('MyVaultSecret!2026');
    });

    it('executes UnlockWithError story interaction test', async () => {
        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Unlock);
        fixture.componentRef.setInput(
            'errorMessage',
            'Unable to decrypt vault. Verify your passphrase and try again.'
        );
        fixture.detectChanges();

        await UnlockWithError.play?.({ canvasElement: fixture.nativeElement } as never);
        expect(fixture.nativeElement.textContent).toContain('Unable to decrypt vault');
    });

    it('executes FirstTimeSetup story interaction test', async () => {
        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Setup);
        fixture.componentRef.setInput('canSwitchMode', true);
        fixture.detectChanges();

        await FirstTimeSetup.play?.({ canvasElement: fixture.nativeElement } as never);
        expect(fixture.nativeElement.textContent).toContain('Strong');
    });

    it('executes UnlockingInProgress story interaction test', async () => {
        fixture.componentRef.setInput('open', true);
        fixture.componentRef.setInput('mode', VaultPassphraseMode.Unlock);
        fixture.componentRef.setInput('isSubmitting', true);
        fixture.detectChanges();

        await UnlockingInProgress.play?.({ canvasElement: fixture.nativeElement } as never);
        expect(fixture.nativeElement.textContent).toContain('Unlocking Vault');
    });
});
