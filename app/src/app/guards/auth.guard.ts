import { inject } from '@angular/core';
import type {
    ActivatedRouteSnapshot,
    CanActivateFn,
    RouterStateSnapshot,
    UrlTree
} from '@angular/router';
import { Router } from '@angular/router';

import { environment } from '../../environments/environment';
import { AuthService } from '../services/auth/auth.service';
import { DemoModeService } from '../services/demo-mode/demo-mode.service';

/**
 * Functional route guard for protected routes.
 * Applied once at the parent route level so all child routes inherit protection.
 * Allows access when authenticated OR when exploring an active local Demo Mode session.
 * Redirects to /sign-in otherwise, preserving the requested URL.
 */
export const authGuard: CanActivateFn = (
    _route: ActivatedRouteSnapshot,
    state: RouterStateSnapshot
): boolean | UrlTree => {
    if (environment.e2e) {
        return true;
    }

    const auth: AuthService = inject(AuthService);
    const demoModeService: DemoModeService = inject(DemoModeService);
    const router: Router = inject(Router);

    if (auth.isLoggedIn() || demoModeService.isDemoMode()) {
        return true;
    }

    return router.createUrlTree(['/sign-in'], { queryParams: { returnUrl: state.url } });
};
