import { TestBed } from '@angular/core/testing';
import type { ActivatedRouteSnapshot, RouterStateSnapshot } from '@angular/router';
import { provideRouter, Router, UrlTree } from '@angular/router';
import { describe, expect, it } from 'vitest';

import { DEV_ONLY_GUARD_ENV, devOnlyGuard } from './dev-only.guard';

describe('devOnlyGuard', () => {
    const dummyRoute = {} as ActivatedRouteSnapshot;
    const dummyState = { url: '/settings/dev' } as RouterStateSnapshot;

    const runGuardWithEnv = (production: boolean, appEnv: string): boolean | UrlTree => {
        TestBed.resetTestingModule();
        TestBed.configureTestingModule({
            providers: [
                provideRouter([]),
                {
                    provide: DEV_ONLY_GUARD_ENV,
                    useValue: { production, appEnv }
                }
            ]
        });

        return TestBed.runInInjectionContext(() => devOnlyGuard(dummyRoute, dummyState)) as
            | boolean
            | UrlTree;
    };

    it('allows access in development builds', () => {
        const result = runGuardWithEnv(false, 'development');
        expect(result).toBe(true);
    });

    it('allows access in staging builds when production flag is false', () => {
        const result = runGuardWithEnv(false, 'staging');
        expect(result).toBe(true);
    });

    it('redirects to root when environment.production is true', () => {
        const result = runGuardWithEnv(true, 'staging');
        const router = TestBed.inject(Router);
        expect(result).toBeInstanceOf(UrlTree);
        expect(router.serializeUrl(result as UrlTree)).toBe('/');
    });

    it('redirects to root when environment.appEnv is production even if production flag is false', () => {
        const result = runGuardWithEnv(false, 'production');
        const router = TestBed.inject(Router);
        expect(result).toBeInstanceOf(UrlTree);
        expect(router.serializeUrl(result as UrlTree)).toBe('/');
    });

    it('redirects to root in full production builds', () => {
        const result = runGuardWithEnv(true, 'production');
        const router = TestBed.inject(Router);
        expect(result).toBeInstanceOf(UrlTree);
        expect(router.serializeUrl(result as UrlTree)).toBe('/');
    });
});
