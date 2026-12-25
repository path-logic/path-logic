import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../../services/auth/auth.service';
import { DemoModeService } from '../../services/demo-mode/demo-mode.service';
import { PostHogService } from '../../services/posthog/posthog.service';
import { SignInComponent } from './sign-in.component';

describe('SignInComponent', () => {
    let fixture: ComponentFixture<SignInComponent>;
    let component: SignInComponent;
    let router: Router;

    let mockAuthService: {
        currentUser: ReturnType<typeof signal<any>>;
        isLoggedIn: ReturnType<typeof signal<boolean>>;
        accessToken: ReturnType<typeof signal<string | null>>;
        signInWithGoogle: ReturnType<typeof vi.fn>;
    };

    let mockDemoModeService: {
        isDemoMode: ReturnType<typeof signal<boolean>>;
        startDemoSession: ReturnType<typeof vi.fn>;
        exitDemoSession: ReturnType<typeof vi.fn>;
    };

    let mockPostHogService: {
        posthog: {
            capture: ReturnType<typeof vi.fn>;
        };
    };

    beforeEach(async () => {
        mockAuthService = {
            currentUser: signal<any>(null),
            isLoggedIn: signal<boolean>(false),
            accessToken: signal<string | null>(null),
            signInWithGoogle: vi.fn().mockResolvedValue(undefined)
        };

        mockDemoModeService = {
            isDemoMode: signal<boolean>(false),
            startDemoSession: vi.fn().mockResolvedValue(undefined),
            exitDemoSession: vi.fn()
        };

        mockPostHogService = {
            posthog: {
                capture: vi.fn()
            }
        };

        await TestBed.configureTestingModule({
            imports: [SignInComponent],
            providers: [
                provideRouter([]),
                { provide: AuthService, useValue: mockAuthService },
                { provide: DemoModeService, useValue: mockDemoModeService },
                { provide: PostHogService, useValue: mockPostHogService }
            ]
        }).compileComponents();

        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(SignInComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('should create the SignInComponent', () => {
        expect(component).toBeTruthy();
    });

    describe('Google SSO Login', () => {
        it('should trigger signInWithGoogle and record PostHog event on button click', async () => {
            const button = fixture.nativeElement.querySelector(
                'button.sign-in-button'
            ) as HTMLButtonElement;
            expect(button).toBeTruthy();

            button.click();
            expect(mockPostHogService.posthog.capture).toHaveBeenCalledWith('sign_in_attempted', {
                provider: 'google'
            });
            expect(mockAuthService.signInWithGoogle).toHaveBeenCalled();

            await fixture.whenStable();
            expect(component.isLoading()).toBe(false);
            expect(component.signInError()).toBeNull();
        });

        it('should show loading spinner and disable button while authenticating', async () => {
            component.isLoading.set(true);
            fixture.detectChanges();

            const button = fixture.nativeElement.querySelector(
                'button.sign-in-button'
            ) as HTMLButtonElement;
            expect(button.disabled).toBe(true);
            expect(fixture.nativeElement.textContent).toContain('Authenticating...');
            expect(fixture.nativeElement.querySelector('.spinner')).toBeTruthy();
        });

        it('should handle popup-closed-by-user error gracefully', async () => {
            mockAuthService.signInWithGoogle.mockRejectedValueOnce(
                new Error('Firebase: Error (auth/popup-closed-by-user).')
            );

            await component.signInWithGoogle();
            fixture.detectChanges();

            expect(component.signInError()).toBe('Sign-in cancelled. Please try again.');
            expect(component.isLoading()).toBe(false);
            expect(mockPostHogService.posthog.capture).toHaveBeenCalledWith('sign_in_failed', {
                provider: 'google',
                error_type: 'popup_closed',
                error_message: 'Firebase: Error (auth/popup-closed-by-user).'
            });

            const errorEl = fixture.nativeElement.querySelector('.error-message');
            expect(errorEl?.textContent).toContain('Sign-in cancelled. Please try again.');
        });

        it('should handle popup-blocked error gracefully', async () => {
            mockAuthService.signInWithGoogle.mockRejectedValueOnce(
                new Error('Firebase: Error (auth/popup-blocked).')
            );

            await component.signInWithGoogle();
            fixture.detectChanges();

            expect(component.signInError()).toBe(
                'Pop-up was blocked. Please allow pop-ups for this site and try again.'
            );
            expect(mockPostHogService.posthog.capture).toHaveBeenCalledWith('sign_in_failed', {
                provider: 'google',
                error_type: 'popup_blocked',
                error_message: 'Firebase: Error (auth/popup-blocked).'
            });
        });

        it('should handle network-request-failed error gracefully', async () => {
            mockAuthService.signInWithGoogle.mockRejectedValueOnce(
                new Error('Firebase: Error (auth/network-request-failed).')
            );

            await component.signInWithGoogle();
            fixture.detectChanges();

            expect(component.signInError()).toBe(
                'Network error. Please check your connection and try again.'
            );
            expect(mockPostHogService.posthog.capture).toHaveBeenCalledWith('sign_in_failed', {
                provider: 'google',
                error_type: 'network_error',
                error_message: 'Firebase: Error (auth/network-request-failed).'
            });
        });

        it('should handle generic unknown error gracefully', async () => {
            mockAuthService.signInWithGoogle.mockRejectedValueOnce(
                new Error('Unexpected system error occurred.')
            );

            await component.signInWithGoogle();
            fixture.detectChanges();

            expect(component.signInError()).toBe('Unexpected system error occurred.');
            expect(mockPostHogService.posthog.capture).toHaveBeenCalledWith('sign_in_failed', {
                provider: 'google',
                error_type: 'unknown',
                error_message: 'Unexpected system error occurred.'
            });
        });
    });

    describe('Storage Mode & Trust Descriptions', () => {
        it('should display brand tagline describing encrypted local-first mode', () => {
            const text = fixture.nativeElement.textContent;
            expect(text).toContain('Personal Finance · Local-First · Encrypted');
        });

        it('should display End-to-End Encrypted storage mode description', () => {
            const text = fixture.nativeElement.textContent;
            expect(text).toContain('End-to-End Encrypted');
            expect(text).toContain('Your data is encrypted locally before it leaves your browser.');
        });

        it('should display User-Owned Storage description', () => {
            const text = fixture.nativeElement.textContent;
            expect(text).toContain('User-Owned Storage');
            expect(text).toContain('Data is stored exclusively in your own Google Drive.');
        });

        it('should display Zero-Knowledge Architecture description', () => {
            const text = fixture.nativeElement.textContent;
            expect(text).toContain('Zero-Knowledge Architecture');
            expect(text).toContain(
                'Path Logic never sees, stores, or has access to your financial data.'
            );
        });
    });

    describe('Try Demo Mode', () => {
        it('renders the Try Demo Mode button alongside Google SSO', () => {
            const demoBtn = fixture.nativeElement.querySelector(
                '[data-testid="try-demo-mode-btn"]'
            ) as HTMLButtonElement;
            expect(demoBtn).not.toBeNull();
            expect(demoBtn.textContent).toContain('Try Demo Mode');
        });

        it('starts an isolated Demo Mode session and navigates to / on click', async () => {
            const navSpy = vi.spyOn(router, 'navigateByUrl').mockResolvedValue(true);
            const demoBtn = fixture.nativeElement.querySelector(
                '[data-testid="try-demo-mode-btn"]'
            ) as HTMLButtonElement;

            demoBtn.click();
            await fixture.whenStable();

            expect(mockPostHogService.posthog.capture).toHaveBeenCalledWith('demo_mode_started');
            expect(mockDemoModeService.startDemoSession).toHaveBeenCalledTimes(1);
            expect(navSpy).toHaveBeenCalledWith('/');
            expect(component.isStartingDemo()).toBe(false);
        });

        it('displays an error message if starting Demo Mode fails', async () => {
            mockDemoModeService.startDemoSession.mockRejectedValueOnce(
                new Error('WASM SQLite failed to load')
            );

            await component.tryDemoMode();
            fixture.detectChanges();

            expect(component.signInError()).toBe('WASM SQLite failed to load');
            expect(component.isStartingDemo()).toBe(false);
        });
    });
});
