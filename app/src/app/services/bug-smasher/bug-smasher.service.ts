import { isPlatformBrowser } from '@angular/common';
import { DestroyRef, effect, inject, Injectable, PLATFORM_ID, signal } from '@angular/core';
import type {
    AppParadigm,
    MountedBugSmasherWidget,
    WasmBridge,
    WasmBridgeDiagnostics,
    WidgetCorner,
    WidgetTheme
} from '@bug-smasher/web-sdk';

import { environment } from '../../../environments/environment';
import { LedgerStore } from '../ledger-store/ledger.store';
import { type ThemePreference, ThemeService } from '../theme/theme.service';

export interface IBugSmasherRuntimeConfig {
    enabled: boolean;
    endpoint: string;
    projectId?: string;
    ingestKey: string;
    appVersion?: string;
    corner?: WidgetCorner;
    theme?: WidgetTheme;
    hotkey?: string;
    label?: string;
}

const RUNTIME_CONFIG_URL = '/bug-smasher-config.json';

function mapThemePreference(
    preference: ThemePreference,
    widgetThemeEnum: typeof WidgetTheme
): WidgetTheme {
    switch (preference) {
        case 'light':
            return widgetThemeEnum.Light;
        case 'dark':
            return widgetThemeEnum.Dark;
        case 'system':
        default:
            return widgetThemeEnum.Auto;
    }
}

function isValidRuntimeConfig(raw: unknown): raw is IBugSmasherRuntimeConfig {
    if (typeof raw !== 'object' || raw === null) {
        return false;
    }
    const candidate = raw as Record<string, unknown>;
    const endpoint = typeof candidate['endpoint'] === 'string' ? candidate['endpoint'].trim() : '';
    const ingestKey =
        typeof candidate['ingestKey'] === 'string' ? candidate['ingestKey'].trim() : '';
    if (candidate['enabled'] !== true || ingestKey.length === 0) {
        return false;
    }
    return endpoint.startsWith('http://') || endpoint.startsWith('https://');
}

/**
 * Integrates the capability-aware Bug Smasher widget lazily into Path Logic.
 *
 * - Dynamically imports `@bug-smasher/web-sdk` so the initial bundle pays 0 KB overhead.
 * - Syncs widget light/dark/system theme with `ThemeService`.
 * - Registers a privacy-safe `sql.js` WASM bridge emitting ONLY operational status
 *   and aggregate counts (ZERO financial names, balances, notes, payees, or emails).
 */
@Injectable({ providedIn: 'root' })
export class BugSmasherService {
    private readonly platformId = inject(PLATFORM_ID);
    private readonly themeService = inject(ThemeService);
    private readonly ledgerStore = inject(LedgerStore);
    private readonly destroyRef = inject(DestroyRef, { optional: true });

    readonly isActive = signal<boolean>(false);

    private mounted: MountedBugSmasherWidget | null = null;
    private unregisterWasmBridge: (() => void) | null = null;
    private widgetThemeEnum: typeof WidgetTheme | null = null;
    private started = false;
    private disposed = false;

    constructor() {
        effect(() => {
            const pref = this.themeService.preference();
            if (this.mounted && this.widgetThemeEnum) {
                this.mounted.element.setTheme(mapThemePreference(pref, this.widgetThemeEnum));
            }
        });
        this.destroyRef?.onDestroy(() => {
            this.dispose();
        });
    }

    async initialize(overrideConfig?: Partial<IBugSmasherRuntimeConfig> | null): Promise<boolean> {
        if (!isPlatformBrowser(this.platformId)) {
            return false;
        }
        if (this.started && overrideConfig === undefined) {
            return this.isActive();
        }
        this.started = true;
        this.disposed = false;

        try {
            const config =
                overrideConfig !== undefined
                    ? isValidRuntimeConfig(overrideConfig)
                        ? overrideConfig
                        : null
                    : await this.fetchRuntimeConfig();

            if (!config || this.disposed) {
                return false;
            }

            const sdk = await import('@bug-smasher/web-sdk');
            if (this.disposed) {
                return false;
            }

            this.widgetThemeEnum = sdk.WidgetTheme;
            const resolvedTheme =
                config.theme ?? mapThemePreference(this.themeService.preference(), sdk.WidgetTheme);
            const appParadigm: AppParadigm = sdk.AppParadigm.WebHybridDataApp;

            const mounted = sdk.mountBugSmasherWidget({
                endpoint: config.endpoint.trim().replace(/\/+$/, ''),
                ingestKey: config.ingestKey.trim(),
                ...(config.projectId !== undefined ? { projectId: config.projectId } : {}),
                appVersion: config.appVersion ?? '0.1.0',
                appParadigm,
                corner: config.corner ?? sdk.WidgetCorner.BottomRight,
                theme: resolvedTheme,
                hotkey: config.hotkey ?? 'Alt+Shift+B',
                label: config.label ?? 'Report Bug',
                captureConsole: true,
                captureNetwork: true,
                captureWasm: true,
                captureComputedCss: true,
                maxLogEntries: 500,
                maxNetworkEntries: 200
            });

            this.mounted = mounted;
            this.unregisterWasmBridge = mounted.client.registerWasmBridge(
                this.createSqlWasmBridge()
            );
            this.isActive.set(true);
            return true;
        } catch {
            // Keep Path Logic fully usable if optional bug-reporter config or SDK fails to load
            return false;
        }
    }

    private createSqlWasmBridge(): WasmBridge {
        return {
            name: 'sql-wasm',
            version: '1.14.1',
            getDiagnostics: (): WasmBridgeDiagnostics => ({
                customState: {
                    appEnv: environment.appEnv,
                    dbInitialized: this.ledgerStore.isInitialized(),
                    dbRevision: this.ledgerStore.dbRevision(),
                    isDirty: this.ledgerStore.isDirty(),
                    syncStatus: this.ledgerStore.syncStatus(),
                    accountCount: this.ledgerStore.accounts().length,
                    categoryCount: this.ledgerStore.categories().length,
                    transactionCount: this.ledgerStore.transactions().length,
                    scheduleCount: this.ledgerStore.schedules().length,
                    conflictCount: this.ledgerStore.syncConflicts().length
                }
            })
        };
    }

    private async fetchRuntimeConfig(): Promise<IBugSmasherRuntimeConfig | null> {
        if (typeof fetch !== 'function') {
            return null;
        }
        try {
            const response = await fetch(RUNTIME_CONFIG_URL, {
                method: 'GET',
                cache: 'no-store',
                headers: { Accept: 'application/json' }
            });
            if (!response.ok) {
                return null;
            }
            const parsed: unknown = await response.json();
            return isValidRuntimeConfig(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }

    dispose(): void {
        this.disposed = true;
        this.started = false;
        this.unregisterWasmBridge?.();
        this.unregisterWasmBridge = null;
        this.mounted?.destroy();
        this.mounted = null;
        this.isActive.set(false);
    }
}
