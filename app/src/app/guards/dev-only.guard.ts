import { inject, InjectionToken } from '@angular/core';
import type { CanActivateFn, UrlTree } from '@angular/router';
import { Router } from '@angular/router';

import { environment } from '../../environments/environment';
import type { IEnvironment } from '../models/environment.model';

/**
 * Injection token exposing environment flags for deterministic route guard testing.
 */
export const DEV_ONLY_GUARD_ENV = new InjectionToken<Pick<IEnvironment, 'production' | 'appEnv'>>(
    'DEV_ONLY_GUARD_ENV',
    {
        providedIn: 'root',
        factory: (): Pick<IEnvironment, 'production' | 'appEnv'> => environment
    }
);

/**
 * Functional route guard restricting developer tools and style guide routes
 * to non-production builds. Redirects to `/` in production environments.
 */
export const devOnlyGuard: CanActivateFn = (): boolean | UrlTree => {
    const env = inject(DEV_ONLY_GUARD_ENV);
    const router = inject(Router);

    if (!env.production && env.appEnv !== 'production') {
        return true;
    }

    return router.createUrlTree(['/']);
};
