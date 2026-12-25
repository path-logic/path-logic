import type { Meta, StoryObj } from '@storybook/angular';
import { expect, fn, userEvent, within } from 'storybook/test';

import {
    VaultPassphraseDialogComponent,
    VaultPassphraseMode
} from './vault-passphrase-dialog.component';

export const passphraseSubmittedMock = fn();
export const modeChangedMock = fn();
export const signOutRequestedMock = fn();

const meta: Meta<VaultPassphraseDialogComponent> = {
    title: 'Security/VaultPassphraseDialogComponent',
    component: VaultPassphraseDialogComponent,
    tags: ['autodocs'],
    excludeStories: /.*Mock/,
    parameters: {
        layout: 'fullscreen',
        a11y: {
            config: {
                rules: [{ id: 'color-contrast', enabled: false }]
            }
        }
    },
    args: {
        open: true,
        mode: VaultPassphraseMode.Unlock,
        canSwitchMode: false,
        isSubmitting: false,
        errorMessage: null,
        userEmail: 'alex.mercer@pathlogic.io',
        passphraseSubmitted: passphraseSubmittedMock,
        modeChanged: modeChangedMock,
        signOutRequested: signOutRequestedMock
    }
};

export default meta;
type Story = StoryObj<VaultPassphraseDialogComponent>;

export const UnlockVault: Story = {
    args: {
        open: true,
        mode: VaultPassphraseMode.Unlock,
        errorMessage: null
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(
            canvas.getByRole('heading', { name: /unlock your encrypted vault/i })
        ).toBeInTheDocument();

        const input = canvas.getByLabelText(/^vault passphrase$/i);
        await userEvent.type(input, 'MyVaultSecret!2026');

        const submitBtn = canvas.getByRole('button', { name: /unlock vault/i });
        await expect(submitBtn).toBeEnabled();
        await userEvent.click(submitBtn);
    }
};

export const UnlockWithError: Story = {
    args: {
        open: true,
        mode: VaultPassphraseMode.Unlock,
        errorMessage: 'Unable to decrypt vault. Verify your passphrase and try again.'
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(canvas.getByRole('alert')).toHaveTextContent(
            /Unable to decrypt vault\. Verify your passphrase and try again\./i
        );
    }
};

export const FirstTimeSetup: Story = {
    args: {
        open: true,
        mode: VaultPassphraseMode.Setup,
        canSwitchMode: true,
        errorMessage: null
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(
            canvas.getByRole('heading', { name: /create your vault passphrase/i })
        ).toBeInTheDocument();

        const passphraseInput = canvas.getByLabelText(/^vault passphrase$/i);
        const confirmInput = canvas.getByLabelText(/confirm vault passphrase/i);

        await userEvent.type(passphraseInput, 'CorrectHorseBattery#99');
        await userEvent.type(confirmInput, 'CorrectHorseBattery#99');

        await expect(canvas.getByText('Strong')).toBeInTheDocument();
        const createBtn = canvas.getByRole('button', { name: /create encrypted vault/i });
        await expect(createBtn).toBeEnabled();
    }
};

export const UnlockingInProgress: Story = {
    args: {
        open: true,
        mode: VaultPassphraseMode.Unlock,
        isSubmitting: true
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(canvas.getByText(/unlocking vault/i)).toBeInTheDocument();
    }
};
