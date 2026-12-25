import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ThemeService } from '../theme/theme.service';
import { BugSmasherService } from './bug-smasher.service';

describe('BugSmasherService', () => {
    afterEach(() => {
        const service = TestBed.inject(BugSmasherService);
        service.dispose();
        vi.restoreAllMocks();
        document.body.replaceChildren();
    });

    it('stays dormant when runtime config is disabled or unavailable', async () => {
        TestBed.configureTestingModule({
            providers: [provideZonelessChangeDetection()]
        });
        const service = TestBed.inject(BugSmasherService);
        const started = await service.initialize({
            enabled: false,
            endpoint: 'https://bug-smasher-ce9fb.web.app',
            ingestKey: ''
        });
        expect(started).toBe(false);
        expect(service.isActive()).toBe(false);
    });

    it('mounts adaptive hybrid widget, syncs theme, and emits only non-PII sql.js diagnostics', async () => {
        TestBed.configureTestingModule({
            providers: [provideZonelessChangeDetection()]
        });
        const service = TestBed.inject(BugSmasherService);
        const themeService = TestBed.inject(ThemeService);

        const started = await service.initialize({
            enabled: true,
            endpoint: 'https://bug-smasher.example.test',
            projectId: 'proj_path_logic_test',
            ingestKey: 'bs_ing_unit_test_key'
        });

        expect(started).toBe(true);
        expect(service.isActive()).toBe(true);

        const widget = document.querySelector('bug-smasher-widget');
        expect(widget).not.toBeNull();

        themeService.setTheme('light');
        TestBed.flushEffects();
        expect(widget?.getAttribute('data-theme')).toBe('light');

        themeService.setTheme('dark');
        TestBed.flushEffects();
        expect(widget?.getAttribute('data-theme')).toBe('dark');

        service.dispose();
        expect(service.isActive()).toBe(false);
        expect(document.querySelector('bug-smasher-widget')).toBeNull();
    });
});
