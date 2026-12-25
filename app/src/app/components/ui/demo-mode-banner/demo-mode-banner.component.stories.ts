import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { expect, fn, userEvent, within } from 'storybook/test';

import { DemoModeService } from '../../../services/demo-mode/demo-mode.service';
import { DemoModeBannerComponent } from './demo-mode-banner.component';

const createMockDemoModeService = (active = true) => {
    const isDemoMode = signal<boolean>(active);
    return {
        isDemoMode,
        exitDemoSession: fn(() => {
            isDemoMode.set(false);
        })
    };
};

const meta: Meta<DemoModeBannerComponent> = {
    title: 'UI/DemoModeBannerComponent',
    component: DemoModeBannerComponent,
    tags: ['autodocs'],
    parameters: {
        layout: 'fullscreen'
    }
};

export default meta;
type Story = StoryObj<DemoModeBannerComponent>;

export const ActiveDemoMode: Story = {
    decorators: [
        applicationConfig({
            providers: [
                provideRouter([]),
                { provide: DemoModeService, useValue: createMockDemoModeService(true) }
            ]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(
            canvas.getByText(/Demo Mode — Sample Data \(Local Only\)/i)
        ).toBeInTheDocument();
        const exitButton = canvas.getByRole('button', { name: /Exit Demo/i });
        await expect(exitButton).toBeInTheDocument();
    }
};

export const ExitDemoInteraction: Story = {
    decorators: [
        applicationConfig({
            providers: [
                provideRouter([]),
                { provide: DemoModeService, useValue: createMockDemoModeService(true) }
            ]
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const exitButton = canvas.getByRole('button', { name: /Exit Demo/i });
        await userEvent.click(exitButton);
    }
};

export const HiddenWhenNotInDemoMode: Story = {
    decorators: [
        applicationConfig({
            providers: [
                provideRouter([]),
                { provide: DemoModeService, useValue: createMockDemoModeService(false) }
            ]
        })
    ]
};
