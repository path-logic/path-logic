import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    provideRouter,
    UrlTree,
    type ActivatedRouteSnapshot,
    type RouterStateSnapshot
} from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';

import { AuthService } from '../services/auth/auth.service';
import { DemoModeService } from '../services/demo-mode/demo-mode.service';
import { authGuard } from './auth.guard';

describe('authGuard', () => {
    const mockIsLoggedIn = signal<boolean>(false);
    const mockIsDemoMode = signal<boolean>(false);

    beforeEach(() => {
        mockIsLoggedIn.set(false);
        mockIsDemoMode.set(false);

        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                {
                    provide: AuthService,
                    useValue: {
                        isLoggedIn: mockIsLoggedIn
                    }
                },
                {
                    provide: DemoModeService,
                    useValue: {
                        isDemoMode: mockIsDemoMode
                    }
                }
            ]
        });
    });

    it('redirects unauthenticated non-demo users to /sign-in with returnUrl', () => {
        const result = TestBed.runInInjectionContext(() =>
            authGuard({} as ActivatedRouteSnapshot, { url: '/categories' } as RouterStateSnapshot)
        );

        expect(result instanceof UrlTree).toBe(true);
        expect((result as UrlTree).toString()).toBe('/sign-in?returnUrl=%2Fcategories');
    });

    it('allows navigation when user is logged in via AuthService', () => {
        mockIsLoggedIn.set(true);

        const result = TestBed.runInInjectionContext(() =>
            authGuard({} as ActivatedRouteSnapshot, { url: '/accounts' } as RouterStateSnapshot)
        );

        expect(result).toBe(true);
    });

    it('allows navigation when DemoModeService.isDemoMode() is true', () => {
        mockIsDemoMode.set(true);

        const result = TestBed.runInInjectionContext(() =>
            authGuard({} as ActivatedRouteSnapshot, { url: '/categories' } as RouterStateSnapshot)
        );

        expect(result).toBe(true);
    });
});
