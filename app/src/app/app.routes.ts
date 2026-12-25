import type { Routes } from '@angular/router';

import { authGuard } from './guards/auth.guard';
import { devOnlyGuard } from './guards/dev-only.guard';

/**
 * Application route configuration.
 *
 * The authGuard is applied ONCE at the parent route level.
 * All child routes inherit protection automatically — no need to repeat canActivate.
 */
export const appRoutes: Routes = [
    // Public routes (no guard)
    {
        path: 'sign-in',
        loadComponent: () =>
            import('./pages/sign-in/sign-in.component').then(m => m.SignInComponent)
    },

    // Protected routes — authGuard applied ONCE at this parent level
    {
        path: '',
        canActivate: [authGuard],
        children: [
            {
                path: '',
                loadComponent: () =>
                    import('./pages/dashboard/dashboard.component').then(m => m.DashboardComponent)
            },
            {
                path: 'accounts',
                loadComponent: () =>
                    import('./pages/accounts/accounts-page.component').then(
                        m => m.AccountsPageComponent
                    )
            },
            {
                path: 'accounts/new',
                loadComponent: () =>
                    import('./pages/accounts/form/account-form.component').then(
                        m => m.AccountFormComponent
                    )
            },
            {
                path: 'accounts/:accountId',
                loadComponent: () =>
                    import('./pages/account-detail/account-detail.component').then(
                        m => m.AccountDetailComponent
                    )
            },
            {
                path: 'accounts/:accountId/transactions/:transactionId/splits',
                loadComponent: () =>
                    import(
                        './pages/ledger/split-transaction-page/split-transaction-page.component'
                    ).then(m => m.SplitTransactionPageComponent)
            },
            {
                path: 'accounts/:accountId/info',
                loadComponent: () =>
                    import('./pages/account-detail/info/account-info.component').then(
                        m => m.AccountInfoComponent
                    )
            },
            {
                path: 'accounts/:accountId/settings',
                redirectTo: ({ params }) => `/accounts/${params['accountId']}/info`
            },
            {
                path: 'payees',
                children: [
                    {
                        path: '',
                        loadComponent: () =>
                            import('./pages/payees/payees-page.component').then(
                                m => m.PayeesPageComponent
                            )
                    },
                    {
                        path: 'new',
                        loadComponent: () =>
                            import('./pages/payees/form/payee-form.component').then(
                                m => m.PayeeFormComponent
                            )
                    },
                    {
                        path: ':id/edit',
                        loadComponent: () =>
                            import('./pages/payees/form/payee-form.component').then(
                                m => m.PayeeFormComponent
                            )
                    }
                ]
            },
            {
                path: 'categories',
                loadComponent: () =>
                    import('./pages/categories/categories-page.component').then(
                        m => m.CategoriesPageComponent
                    )
            },
            {
                path: 'settings',
                children: [
                    {
                        path: '',
                        loadComponent: () =>
                            import('./pages/settings/settings-page.component').then(
                                m => m.SettingsPageComponent
                            )
                    },
                    {
                        path: 'mny-migration',
                        loadComponent: () =>
                            import(
                                './components/export-import/mny-migration-dialog/mny-migration-dialog.component'
                            ).then(m => m.MnyMigrationDialogComponent)
                    },
                    {
                        path: 'dev',
                        canActivate: [devOnlyGuard],
                        children: [
                            {
                                path: '',
                                loadComponent: () =>
                                    import('./pages/settings/dev/dev-index.component').then(
                                        m => m.DevIndexComponent
                                    )
                            },
                            {
                                path: 'auth',
                                loadComponent: () =>
                                    import('./pages/settings/dev/auth/dev-auth.component').then(
                                        m => m.DevAuthComponent
                                    )
                            },
                            {
                                path: 'maintenance',
                                loadComponent: () =>
                                    import(
                                        './pages/settings/dev/maintenance/dev-maintenance.component'
                                    ).then(m => m.DevMaintenanceComponent)
                            },
                            {
                                path: 'sync-test',
                                loadComponent: () =>
                                    import(
                                        './pages/settings/dev/sync-test/sync-test.component'
                                    ).then(m => m.SyncTestComponent)
                            },
                            {
                                path: 'qif-test',
                                loadComponent: () =>
                                    import('./pages/settings/dev/qif-test/qif-test.component').then(
                                        m => m.QifTestComponent
                                    )
                            },
                            {
                                path: 'mny-inspector',
                                loadComponent: () =>
                                    import(
                                        './pages/settings/dev/mny-inspector/mny-inspector.component'
                                    ).then(m => m.DevMnyInspectorComponent)
                            }
                        ]
                    },
                    {
                        path: 'style-guide',
                        canActivate: [devOnlyGuard],
                        loadComponent: () =>
                            import('./pages/settings/style-guide/style-guide.component').then(
                                m => m.StyleGuideComponent
                            )
                    }
                ]
            },
            {
                path: 'recurring',
                children: [
                    {
                        path: '',
                        loadComponent: () =>
                            import('./pages/recurring/recurring-dashboard.component').then(
                                m => m.RecurringDashboardComponent
                            )
                    },
                    {
                        path: 'new',
                        loadComponent: () =>
                            import('./pages/recurring/form/recurring-schedule-form.component').then(
                                m => m.RecurringScheduleFormComponent
                            )
                    },
                    {
                        path: ':id/edit',
                        loadComponent: () =>
                            import('./pages/recurring/form/recurring-schedule-form.component').then(
                                m => m.RecurringScheduleFormComponent
                            )
                    }
                ]
            }
            // Additional routes will be added during component porting:
        ]
    },

    // Wildcard redirect
    { path: '**', redirectTo: '' }
];
