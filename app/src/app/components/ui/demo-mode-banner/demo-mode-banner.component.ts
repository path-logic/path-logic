import { ChangeDetectionStrategy, Component, inject, type Signal } from '@angular/core';
import { Router } from '@angular/router';

import { DemoModeService } from '../../../services/demo-mode/demo-mode.service';

/**
 * Slim top banner displayed across the application shell when exploring Demo Mode.
 * Clearly communicates that sample data is local-only and provides a 1-click exit back to `/sign-in`.
 */
@Component({
    selector: 'demo-mode-banner',
    standalone: true,
    imports: [],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        @if (isDemoMode()) {
            <div
                role="region"
                aria-label="Demo Mode Active"
                data-testid="demo-mode-banner"
                class="bg-primary/10 dark:bg-primary/20 border-b border-primary/25 text-surface-900 dark:text-surface-50 px-4 py-2 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs font-medium sticky top-0 z-[75] backdrop-blur-md"
            >
                <div class="flex items-center gap-2">
                    <i class="pi pi-compass text-primary text-sm" aria-hidden="true"></i>
                    <span class="font-semibold tracking-tight">
                        Demo Mode — Sample Data (Local Only)
                    </span>
                </div>
                <button
                    type="button"
                    data-testid="exit-demo-btn"
                    (click)="exitDemo()"
                    class="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-primary hover:bg-primary/90 text-white text-[11px] font-black uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 shrink-0 shadow-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                >
                    <i class="pi pi-sign-out text-xs" aria-hidden="true"></i>
                    <span>Exit Demo</span>
                </button>
            </div>
        }
    `
})
export class DemoModeBannerComponent {
    private readonly demoModeService: DemoModeService = inject(DemoModeService);
    private readonly router: Router | null = inject(Router, { optional: true });

    readonly isDemoMode: Signal<boolean> = this.demoModeService.isDemoMode;

    exitDemo(): void {
        this.demoModeService.exitDemoSession();
        if (this.router) {
            void this.router.navigate(['/sign-in']);
        }
    }
}
