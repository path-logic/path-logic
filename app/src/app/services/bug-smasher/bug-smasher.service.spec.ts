import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ThemeService } from '../theme/theme.service';
import {
    AppParadigm,
    type IBugSmasherSdkModule,
    type IBugSmasherWidgetConfig,
    type IBugSmasherWidgetElement,
    type IWasmBridge,
    type IWasmBridgeDiagnostics,
    WidgetCorner,
    WidgetTheme
} from './bug-smasher-sdk.types';
import {
    BUG_SMASHER_SDK_LOADER,
    BugSmasherService,
    normalizeBugSmasherOrigin,
    resolveBugSmasherBundleUrl
} from './bug-smasher.service';

interface IMockSdkHarness {
    sdk: IBugSmasherSdkModule;
    loader: ReturnType<typeof vi.fn>;
    mountSpy: ReturnType<typeof vi.fn>;
    setThemeSpy: ReturnType<typeof vi.fn>;
    destroySpy: ReturnType<typeof vi.fn>;
    unregisterSpy: ReturnType<typeof vi.fn>;
    getRegisteredBridge: () => IWasmBridge | null;
    getMountConfig: () => IBugSmasherWidgetConfig | null;
}

function createMockSdkHarness(): IMockSdkHarness {
    let registeredBridge: IWasmBridge | null = null;
    let mountConfig: IBugSmasherWidgetConfig | null = null;

    const unregisterSpy = vi.fn();
    const destroySpy = vi.fn(() => {
        document.querySelector('bug-smasher-widget')?.remove();
    });
    const setThemeSpy = vi.fn((theme: WidgetTheme) => {
        document.querySelector('bug-smasher-widget')?.setAttribute('data-theme', theme);
    });

    const mountSpy = vi.fn((config: IBugSmasherWidgetConfig) => {
        mountConfig = config;
        const element = document.createElement('bug-smasher-widget') as IBugSmasherWidgetElement;
        element.setTheme = setThemeSpy;
        element.open = async () => undefined;
        element.close = () => undefined;
        element.getPriority = () => 'p3' as never;
        element.getHostAppProfile = () => null;
        element.destroy = destroySpy;
        element.setAttribute('data-theme', config.theme ?? WidgetTheme.Auto);
        document.body.appendChild(element);

        return {
            client: {
                registerWasmBridge: (bridge: IWasmBridge) => {
                    registeredBridge = bridge;
                    return unregisterSpy;
                },
                getHostAppProfile: () => ({
                    platform: 'web' as never,
                    paradigm: AppParadigm.WebHybridDataApp,
                    capabilities: [],
                    touchFriendly: false,
                    summary: 'Web Hybrid'
                }),
                destroy: vi.fn()
            },
            element,
            destroy: destroySpy
        };
    });

    const sdk: IBugSmasherSdkModule = {
        WIDGET_SDK_VERSION: '0.2.0',
        BUILD_SHA: '7eafa0d12345',
        WidgetCorner,
        WidgetTheme,
        AppParadigm,
        mountBugSmasherWidget: mountSpy
    };

    const loader = vi.fn(async () => sdk);

    return {
        sdk,
        loader,
        mountSpy,
        setThemeSpy,
        destroySpy,
        unregisterSpy,
        getRegisteredBridge: () => registeredBridge,
        getMountConfig: () => mountConfig
    };
}

describe('BugSmasherService', () => {
    afterEach(() => {
        const service = TestBed.inject(BugSmasherService);
        service.dispose();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('normalizes endpoint origins and resolves default or explicit bundle URLs', () => {
        expect(
            normalizeBugSmasherOrigin('https://bug-smasher-ce9fb.web.app/api/v1/ingest/bugs/')
        ).toBe('https://bug-smasher-ce9fb.web.app');
        expect(normalizeBugSmasherOrigin('https://bug-smasher-ce9fb.web.app///')).toBe(
            'https://bug-smasher-ce9fb.web.app'
        );
        expect(resolveBugSmasherBundleUrl('https://bug-smasher-ce9fb.web.app')).toBe(
            'https://bug-smasher-ce9fb.web.app/sdk/bug-smasher-widget.mjs'
        );
        expect(
            resolveBugSmasherBundleUrl(
                'https://bug-smasher-ce9fb.web.app',
                'https://cdn.example.test/custom-widget.mjs'
            )
        ).toBe('https://cdn.example.test/custom-widget.mjs');
        expect(
            resolveBugSmasherBundleUrl(
                'https://bug-smasher-ce9fb.web.app',
                '/local/bug-smasher-widget.mjs'
            )
        ).toBe('/local/bug-smasher-widget.mjs');
    });

    it('stays dormant when runtime config is disabled or unavailable', async () => {
        const harness = createMockSdkHarness();
        TestBed.configureTestingModule({
            providers: [
                provideZonelessChangeDetection(),
                { provide: BUG_SMASHER_SDK_LOADER, useValue: harness.loader }
            ]
        });
        const service = TestBed.inject(BugSmasherService);
        const started = await service.initialize({
            enabled: false,
            endpoint: 'https://bug-smasher-ce9fb.web.app',
            ingestKey: ''
        });
        expect(started).toBe(false);
        expect(service.isActive()).toBe(false);
        expect(harness.loader).not.toHaveBeenCalled();
    });

    it('loads hosted ESM bundle from normalized origin, exposes metadata, syncs theme, and emits non-PII sql.js diagnostics', async () => {
        const harness = createMockSdkHarness();
        const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
        TestBed.configureTestingModule({
            providers: [
                provideZonelessChangeDetection(),
                { provide: BUG_SMASHER_SDK_LOADER, useValue: harness.loader }
            ]
        });
        const service = TestBed.inject(BugSmasherService);
        const themeService = TestBed.inject(ThemeService);

        const started = await service.initialize({
            enabled: true,
            endpoint: 'https://bug-smasher.example.test/api/v1/ingest/bugs/',
            dashboardUrl: 'https://dashboard.example.test/',
            projectId: 'proj_path_logic_test',
            ingestKey: 'bs_ing_unit_test_key'
        });

        expect(started).toBe(true);
        expect(service.isActive()).toBe(true);
        expect(service.sdkVersion()).toBe('0.2.0');
        expect(service.buildSha()).toBe('7eafa0d12345');
        expect(harness.loader).toHaveBeenCalledWith(
            'https://bug-smasher.example.test/sdk/bug-smasher-widget.mjs'
        );
        expect(infoSpy).toHaveBeenCalledWith(
            '[bug-smasher] Widget v0.2.0 (7eafa0d12345) mounted from https://bug-smasher.example.test'
        );

        const mountConfig = harness.getMountConfig();
        expect(mountConfig?.endpoint).toBe('https://bug-smasher.example.test');
        expect(mountConfig?.dashboardUrl).toBe('https://dashboard.example.test');
        expect(mountConfig?.appParadigm).toBe(AppParadigm.WebHybridDataApp);

        const bridge = harness.getRegisteredBridge();
        expect(bridge?.name).toBe('sql-wasm');
        const diagnostics = bridge?.getDiagnostics?.() as IWasmBridgeDiagnostics;
        expect(diagnostics.customState).toMatchObject({
            dbInitialized: expect.any(Boolean),
            accountCount: expect.any(Number),
            categoryCount: expect.any(Number),
            transactionCount: expect.any(Number),
            scheduleCount: expect.any(Number),
            conflictCount: expect.any(Number)
        });

        const widget = document.querySelector('bug-smasher-widget');
        expect(widget).not.toBeNull();

        themeService.setTheme('light');
        TestBed.flushEffects();
        expect(widget?.getAttribute('data-theme')).toBe('light');

        themeService.setTheme('dark');
        TestBed.flushEffects();
        expect(widget?.getAttribute('data-theme')).toBe('dark');

        service.dispose();
        expect(harness.unregisterSpy).toHaveBeenCalledTimes(1);
        expect(harness.destroySpy).toHaveBeenCalledTimes(1);
        expect(service.isActive()).toBe(false);
        expect(service.sdkVersion()).toBeNull();
        expect(service.buildSha()).toBeNull();
        expect(document.querySelector('bug-smasher-widget')).toBeNull();
    });

    it('uses explicit bundleUrl override when provided', async () => {
        const harness = createMockSdkHarness();
        vi.spyOn(console, 'info').mockImplementation(() => undefined);
        TestBed.configureTestingModule({
            providers: [
                provideZonelessChangeDetection(),
                { provide: BUG_SMASHER_SDK_LOADER, useValue: harness.loader }
            ]
        });
        const service = TestBed.inject(BugSmasherService);

        const started = await service.initialize({
            enabled: true,
            endpoint: 'https://bug-smasher.example.test',
            bundleUrl: 'https://sdk-override.example.test/bug-smasher-widget.mjs',
            ingestKey: 'bs_ing_unit_test_key'
        });

        expect(started).toBe(true);
        expect(harness.loader).toHaveBeenCalledWith(
            'https://sdk-override.example.test/bug-smasher-widget.mjs'
        );
    });

    it('degrades gracefully without throwing when the remote bundle fails to load', async () => {
        const failingLoader = vi.fn(async () => {
            throw new Error('Network offline');
        });
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        TestBed.configureTestingModule({
            providers: [
                provideZonelessChangeDetection(),
                { provide: BUG_SMASHER_SDK_LOADER, useValue: failingLoader }
            ]
        });
        const service = TestBed.inject(BugSmasherService);

        const started = await service.initialize({
            enabled: true,
            endpoint: 'https://bug-smasher.example.test',
            ingestKey: 'bs_ing_unit_test_key'
        });

        expect(started).toBe(false);
        expect(service.isActive()).toBe(false);
        expect(service.sdkVersion()).toBeNull();
        expect(service.buildSha()).toBeNull();
        expect(warnSpy).toHaveBeenCalledTimes(1);
    });
});
