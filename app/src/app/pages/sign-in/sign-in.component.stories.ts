import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { expect, fn, userEvent, within } from 'storybook/test';

import { AuthService } from '../../services/auth/auth.service';
import { DemoModeService } from '../../services/demo-mode/demo-mode.service';
import { FirebaseService } from '../../services/firebase/firebase.service';
import { SignInComponent } from './sign-in.component';

/**
 * Mock AuthService that allows us to control the loading/error states
 * without actually hitting Firebase during Storybook rendering.
 */
class MockAuthService {
    async signInWithGoogle(): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, 400));
    }
}

class MockAuthServiceError {
    async signInWithGoogle(): Promise<void> {
        return new Promise((_, reject) => {
            setTimeout(() => {
                reject(new Error('Firebase: Error (auth/popup-closed-by-user).'));
            }, 400);
        });
    }
}

class MockAuthServiceNetworkError {
    async signInWithGoogle(): Promise<void> {
        return new Promise((_, reject) => {
            setTimeout(() => {
                reject(new Error('Firebase: Error (auth/network-request-failed).'));
            }, 400);
        });
    }
}

const createMockDemoModeService = () => ({
    isDemoMode: signal<boolean>(false),
    startDemoSession: fn(async () => new Promise<void>(resolve => setTimeout(resolve, 200))),
    exitDemoSession: fn()
});

const meta: Meta<SignInComponent> = {
    title: 'Auth/SignInComponent',
    component: SignInComponent,
    tags: ['autodocs'],
    decorators: [
        applicationConfig({
            providers: [
                provideRouter([]),
                { provide: FirebaseService, useValue: {} },
                { provide: DemoModeService, useValue: createMockDemoModeService() }
            ]
        })
    ],
    parameters: {
        layout: 'fullscreen'
    }
};

export default meta;
type Story = StoryObj<SignInComponent>;

/**
 * The standard sign-in page state.
 */
export const Default: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: AuthService, useClass: MockAuthService }]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(
            canvas.getByRole('button', { name: /continue with google/i })
        ).toBeInTheDocument();
        await expect(canvas.getByRole('button', { name: /try demo mode/i })).toBeInTheDocument();
    }
};

/**
 * Simulates a user clicking the sign-in button and waiting for the popup.
 */
export const InteractiveLogin: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: AuthService, useClass: MockAuthService }]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const button = canvas.getByRole('button', { name: /continue with google/i });
        await userEvent.click(button);
        await expect(canvas.getByText(/authenticating/i)).toBeInTheDocument();
        await new Promise(resolve => setTimeout(resolve, 500));
    }
};

/**
 * Simulates a user launching Demo Mode directly from `/sign-in`.
 */
export const TryDemoMode: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: AuthService, useClass: MockAuthService }]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const demoButton = canvas.getByRole('button', { name: /try demo mode/i });
        await userEvent.click(demoButton);
        await new Promise(resolve => setTimeout(resolve, 300));
    }
};

/**
 * State shown when the user closes the Google sign-in popup.
 */
export const PopupClosedError: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: AuthService, useClass: MockAuthServiceError }]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await userEvent.click(canvas.getByRole('button', { name: /continue with google/i }));
        await new Promise(resolve => setTimeout(resolve, 500));
        await expect(canvas.getByText(/sign-in cancelled/i)).toBeInTheDocument();
    }
};

/**
 * State shown when there is a network error during sign-in.
 */
export const NetworkError: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: AuthService, useClass: MockAuthServiceNetworkError }]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await userEvent.click(canvas.getByRole('button', { name: /continue with google/i }));
        await new Promise(resolve => setTimeout(resolve, 500));
        await expect(canvas.getByText(/network error/i)).toBeInTheDocument();
    }
};
