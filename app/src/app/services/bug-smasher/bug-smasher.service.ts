import { isPlatformBrowser } from '@angular/common';
import {
    DestroyRef,
    effect,
    inject,
    Injectable,
    InjectionToken,
    PLATFORM_ID,
    signal
} from '@angular/core';

import { environment } from '../../../environments/environment';
import { LedgerStore } from '../ledger-store/ledger.store';
import { type ThemePreference, ThemeService } from '../theme/theme.service';
import type {
    AppParadigm,
    IBugSmasherSdkModule,
    IMountedBugSmasherWidget,
    IWasmBridge,
    IWasmBridgeDiagnostics,
    WidgetCorner,
    WidgetTheme
} from './bug-smasher-sdk.types';

export interface IBugSmasherRuntimeConfig {
    enabled: boolean;
    endpoint: string;
    bundleUrl?: string;
    dashboardUrl?: string;
    projectId?: string;
    ingestKey: string;
    appVersion?: string;
    corner?: WidgetCorner;
    theme?: WidgetTheme;
    hotkey?: string;
    label?: string;
}

export type BugSmasherSdkLoader = (bundleUrl: string) => Promise<IBugSmasherSdkModule>;

export const BUG_SMASHER_SDK_LOADER: InjectionToken<BugSmasherSdkLoader> =
    new InjectionToken<BugSmasherSdkLoader>('BUG_SMASHER_SDK_LOADER', {
        providedIn: 'root',
        factory: (): BugSmasherSdkLoader => {
            return (bundleUrl: string): Promise<IBugSmasherSdkModule> =>
                import(/* @vite-ignore */ bundleUrl) as Promise<IBugSmasherSdkModule>;
        }
    });

const RUNTIME_CONFIG_URL = '/bug-smasher-config.json';
const HOSTED_SDK_BUNDLE_PATH = '/sdk/bug-smasher-widget.mjs';

export function normalizeBugSmasherOrigin(endpoint: string): string {
    return endpoint
        .trim()
        .replace(/\/+$/, '')
        .replace(/\/api\/v1\/ingest\/bugs$/i, '');
}

export function resolveBugSmasherBundleUrl(origin: string, explicitBundleUrl?: string): string {
    const trimmed = typeof explicitBundleUrl === 'string' ? explicitBundleUrl.trim() : '';
    if (
        trimmed.startsWith('http://') ||
        trimmed.startsWith('https://') ||
        trimmed.startsWith('/')
    ) {
        return trimmed;
    }
    return `${origin}${HOSTED_SDK_BUNDLE_PATH}`;
}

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
 * Integrates the auto-updating hosted Bug Smasher widget lazily into Path Logic.
 *
 * - Dynamically imports `${origin}/sdk/bug-smasher-widget.mjs` at runtime so the
 *   initial bundle pays 0 KB overhead and widget updates propagate on next load.
 * - Syncs widget light/dark/system theme with `ThemeService`.
 * - Registers a privacy-safe `sql.js` WASM bridge emitting ONLY operational status
 *   and aggregate counts (ZERO financial names, balances, notes, payees, or emails).
 */
@Injectable({ providedIn: 'root' })
export class BugSmasherService {
    private readonly platformId = inject(PLATFORM_ID);
    private readonly themeService = inject(ThemeService);
    private readonly ledgerStore = inject(LedgerStore);
    private readonly sdkLoader: BugSmasherSdkLoader = inject(BUG_SMASHER_SDK_LOADER);
    private readonly destroyRef = inject(DestroyRef, { optional: true });

    readonly isActive = signal<boolean>(false);
    readonly sdkVersion = signal<string | null>(null);
    readonly buildSha = signal<string | null>(null);

    private mounted: IMountedBugSmasherWidget | null = null;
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

            const origin = normalizeBugSmasherOrigin(config.endpoint);
            const bundleUrl = resolveBugSmasherBundleUrl(origin, config.bundleUrl);
            const sdk: IBugSmasherSdkModule = await this.sdkLoader(bundleUrl);
            if (this.disposed || typeof sdk?.mountBugSmasherWidget !== 'function') {
                return false;
            }

            this.widgetThemeEnum = sdk.WidgetTheme;
            const resolvedTheme =
                config.theme ?? mapThemePreference(this.themeService.preference(), sdk.WidgetTheme);
            const appParadigm: AppParadigm = sdk.AppParadigm.WebHybridDataApp;
            const dashboardUrl =
                typeof config.dashboardUrl === 'string' && config.dashboardUrl.trim().length > 0
                    ? config.dashboardUrl.trim().replace(/\/+$/, '')
                    : undefined;

            const mounted = sdk.mountBugSmasherWidget({
                endpoint: origin,
                ...(dashboardUrl !== undefined ? { dashboardUrl } : {}),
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
            this.sdkVersion.set(sdk.WIDGET_SDK_VERSION ?? null);
            this.buildSha.set(sdk.BUILD_SHA ?? null);
            this.isActive.set(true);
            console.info(
                `[bug-smasher] Widget v${sdk.WIDGET_SDK_VERSION ?? 'unknown'} (${sdk.BUILD_SHA ?? 'unknown'}) mounted from ${origin}`
            );
            return true;
        } catch (err: unknown) {
            // Keep Path Logic fully usable if optional bug-reporter config or SDK fails to load
            console.warn(
                '[bug-smasher] Widget bundle unavailable; continuing without widget.',
                err
            );
            return false;
        }
    }

    private createSqlWasmBridge(): IWasmBridge {
        return {
            name: 'sql-wasm',
            version: '1.14.1',
            getDiagnostics: (): IWasmBridgeDiagnostics => ({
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
        this.sdkVersion.set(null);
        this.buildSha.set(null);
        this.isActive.set(false);
    }
}
