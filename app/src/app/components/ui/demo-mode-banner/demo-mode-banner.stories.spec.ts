import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DemoModeService } from '../../../services/demo-mode/demo-mode.service';
import { DemoModeBannerComponent } from './demo-mode-banner.component';
import { ActiveDemoMode, ExitDemoInteraction } from './demo-mode-banner.component.stories';

describe('DemoModeBannerComponent (Storybook Interaction Spec Wrapper)', () => {
    let fixture: ComponentFixture<DemoModeBannerComponent>;
    const mockIsDemoMode = signal<boolean>(true);
    const mockExitDemoSession = vi.fn(() => {
        mockIsDemoMode.set(false);
    });

    beforeEach(async () => {
        mockIsDemoMode.set(true);
        mockExitDemoSession.mockClear();

        await TestBed.configureTestingModule({
            imports: [DemoModeBannerComponent],
            providers: [
                provideRouter([]),
                {
                    provide: DemoModeService,
                    useValue: {
                        isDemoMode: mockIsDemoMode,
                        exitDemoSession: mockExitDemoSession
                    }
                }
            ]
        }).compileComponents();

        vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
        fixture = TestBed.createComponent(DemoModeBannerComponent);
        fixture.detectChanges();
    });

    it('executes ActiveDemoMode story interaction test', async () => {
        await ActiveDemoMode.play?.({ canvasElement: fixture.nativeElement } as any);
        expect(fixture.nativeElement.textContent).toContain('Demo Mode — Sample Data (Local Only)');
    });

    it('executes ExitDemoInteraction story interaction test', async () => {
        await ExitDemoInteraction.play?.({ canvasElement: fixture.nativeElement } as any);
        fixture.detectChanges();
        expect(mockExitDemoSession).toHaveBeenCalledTimes(1);
    });
});
