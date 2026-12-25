import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DemoModeService } from '../../../services/demo-mode/demo-mode.service';
import { DemoModeBannerComponent } from './demo-mode-banner.component';

describe('DemoModeBannerComponent', () => {
    let fixture: ComponentFixture<DemoModeBannerComponent>;
    let component: DemoModeBannerComponent;
    let router: Router;

    const mockIsDemoMode = signal<boolean>(false);
    const mockExitDemoSession = vi.fn(() => {
        mockIsDemoMode.set(false);
    });

    beforeEach(async () => {
        mockIsDemoMode.set(false);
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

        router = TestBed.inject(Router);
        fixture = TestBed.createComponent(DemoModeBannerComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    it('creates the component and renders nothing when isDemoMode is false', () => {
        expect(component).toBeTruthy();
        expect(fixture.nativeElement.querySelector('[data-testid="demo-mode-banner"]')).toBeNull();
    });

    it('renders the Demo Mode banner when isDemoMode is true', () => {
        mockIsDemoMode.set(true);
        fixture.detectChanges();

        const banner = fixture.nativeElement.querySelector(
            '[data-testid="demo-mode-banner"]'
        ) as HTMLElement | null;
        expect(banner).not.toBeNull();
        expect(banner?.textContent).toContain('Demo Mode — Sample Data (Local Only)');
        expect(banner?.textContent).toContain('Exit Demo');
    });

    it('calls exitDemoSession and navigates to /sign-in when Exit Demo is clicked', () => {
        const navSpy = vi.spyOn(router, 'navigate').mockResolvedValue(true);
        mockIsDemoMode.set(true);
        fixture.detectChanges();

        const exitBtn = fixture.nativeElement.querySelector(
            '[data-testid="exit-demo-btn"]'
        ) as HTMLButtonElement;
        expect(exitBtn).toBeTruthy();
        exitBtn.click();
        fixture.detectChanges();

        expect(mockExitDemoSession).toHaveBeenCalledTimes(1);
        expect(navSpy).toHaveBeenCalledWith(['/sign-in']);
        expect(fixture.nativeElement.querySelector('[data-testid="demo-mode-banner"]')).toBeNull();
    });
});
