import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import type { ICategory } from '@core';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { expect, fn, userEvent, within } from 'storybook/test';

import { AiAssistantService } from '../../services/ai-assistant/ai-assistant.service';
import { AuthService } from '../../services/auth/auth.service';
import { CommandPaletteService } from '../../services/command-palette/command-palette.service';
import { GeminiService } from '../../services/gemini/gemini.service';
import { LedgerStore } from '../../services/ledger-store/ledger.store';
import { LlmService } from '../../services/llm/llm.service';
import { SecurityManagerService } from '../../services/security-manager/security-manager.service';
import { SidebarContextService } from '../../services/sidebar-context/sidebar-context.service';
import { SyncService } from '../../services/sync/sync.service';
import { ThemeService } from '../../services/theme/theme.service';
import { CategoriesPageComponent } from './categories-page.component';

export const mockStoryCategories: Array<ICategory> = [
    {
        id: 'cat-housing',
        parentId: null,
        name: 'Housing',
        description: 'Primary residence expenses',
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    },
    {
        id: 'cat-rent',
        parentId: 'cat-housing',
        name: 'Rent & Mortgage',
        description: 'Monthly principal, interest, or lease',
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    },
    {
        id: 'cat-food',
        parentId: null,
        name: 'Food & Dining',
        description: 'Groceries, restaurants, and coffee',
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    },
    {
        id: 'cat-groceries',
        parentId: 'cat-food',
        name: 'Groceries',
        description: 'Supermarkets and produce',
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    },
    {
        id: 'cat-archived',
        parentId: null,
        name: 'Legacy Travel',
        description: 'Retired category group',
        isActive: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    }
];

const createMockLedgerStore = (seed: Array<ICategory> = mockStoryCategories) => {
    const categories = signal<Array<ICategory>>(seed.map(c => ({ ...c })));
    return {
        categories,
        transactions: signal([]),
        schedules: signal([]),
        recurringSchedules: signal([]),
        accounts: signal([]),
        payees: signal([]),
        isInitialized: signal(true),
        isLoading: signal(false),
        syncStatus: signal('synced'),
        authError: signal(false),
        hasLocalFallback: signal(true),
        syncConflicts: signal([]),
        mergeCount: signal(0),
        createCategory: fn(async (name: string, parentId: string | null = null) => {
            const created: ICategory = {
                id: `cat-${Date.now()}`,
                parentId,
                name,
                description: null,
                isActive: true,
                createdAt: '2026-03-10T00:00:00Z',
                updatedAt: '2026-03-10T00:00:00Z'
            };
            categories.update(list => [...list, created]);
            return created;
        }),
        updateCategory: fn(async (cat: ICategory) => {
            categories.update(list => list.map(c => (c.id === cat.id ? cat : c)));
        }),
        deleteCategory: fn(async (categoryId: string) => {
            categories.update(list => list.filter(c => c.id !== categoryId));
        })
    };
};

const createShellProviders = (seed: Array<ICategory> = mockStoryCategories) => [
    provideRouter([]),
    { provide: LedgerStore, useValue: createMockLedgerStore(seed) },
    {
        provide: AuthService,
        useValue: {
            currentUser: signal({
                displayName: 'Alex Morgan',
                email: 'alex.morgan@pathlogic.io',
                photoURL: null
            }),
            accessToken: signal<string | null>('valid-token'),
            isLoggedIn: signal<boolean>(true),
            isInitializing: signal<boolean>(false),
            signOut: fn(async () => {}),
            signInWithGoogle: fn(async () => {})
        }
    },
    {
        provide: SecurityManagerService,
        useValue: {
            isIdle: signal<boolean>(false),
            startMonitoring: fn(),
            resetTimers: fn()
        }
    },
    {
        provide: SyncService,
        useValue: {
            isSyncing: signal<boolean>(false),
            getSyncStatus: () => ({ lastSyncTime: 1700000000000 })
        }
    },
    {
        provide: LlmService,
        useValue: {
            newerModelAlert: signal(null),
            checkStartupNewerModel: fn(async () => {}),
            upgradeToNewestModel: fn(async () => {}),
            dismissModelUpgrade: fn(async () => {})
        }
    },
    {
        provide: AiAssistantService,
        useValue: {
            isOpen: signal<boolean>(false),
            messages: signal([]),
            isSending: signal<boolean>(false),
            toggle: fn(),
            open: fn(),
            close: fn(),
            clearChat: fn(),
            sendMessage: fn(async () => {})
        }
    },
    {
        provide: GeminiService,
        useValue: {
            hasKey: () => true,
            apiKey: () => 'mock-key'
        }
    },
    {
        provide: ThemeService,
        useValue: {
            resolvedTheme: signal<string>('light'),
            setTheme: fn(),
            toggleTheme: fn()
        }
    },
    {
        provide: CommandPaletteService,
        useValue: {
            open: fn(),
            close: fn(),
            isOpen: signal<boolean>(false)
        }
    },
    {
        provide: SidebarContextService,
        useValue: {
            customTemplate: signal(null),
            isNavSectionCollapsed: signal<boolean>(false),
            navPosition: signal<'top' | 'bottom'>('top'),
            hasContext: signal<boolean>(false),
            setContext: fn(),
            clearContext: fn(),
            setNavPosition: fn(),
            toggleNavSection: fn(),
            toggleNavPosition: fn()
        }
    }
];

const meta: Meta<CategoriesPageComponent> = {
    title: 'Pages/CategoriesPageComponent',
    component: CategoriesPageComponent,
    excludeStories: ['mockStoryCategories'],
    tags: ['autodocs'],
    parameters: {
        layout: 'fullscreen',
        a11y: {
            config: {
                rules: [{ id: 'color-contrast', enabled: false }]
            }
        }
    }
};

export default meta;
type Story = StoryObj<CategoriesPageComponent>;

export const Default: Story = {
    decorators: [
        applicationConfig({
            providers: createShellProviders()
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(canvas.getByText('Housing')).toBeInTheDocument();
        await expect(canvas.getByText('Rent & Mortgage')).toBeInTheDocument();
        await expect(canvas.getByText('Food & Dining')).toBeInTheDocument();
    }
};

export const CreateCategoryInteraction: Story = {
    decorators: [
        applicationConfig({
            providers: createShellProviders()
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const addBtn = canvas.getByTestId('add-category-btn');
        await userEvent.click(addBtn);

        const nameInput = canvas.getByTestId('category-name-input');
        await userEvent.type(nameInput, 'Subscriptions');

        const saveBtn = canvas.getByTestId('save-category-btn');
        await userEvent.click(saveBtn);

        await expect(canvas.getByText('Subscriptions')).toBeInTheDocument();
    }
};

export const DeleteCategoryConfirmation: Story = {
    decorators: [
        applicationConfig({
            providers: createShellProviders()
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const deleteBtn = canvas.getByTestId('delete-category-cat-archived');
        await userEvent.click(deleteBtn);

        const dialog = canvas.getByTestId('delete-category-dialog');
        await expect(dialog).toBeInTheDocument();

        const confirmBtn = canvas.getByTestId('confirm-delete-category-btn');
        await userEvent.click(confirmBtn);
    }
};

export const EmptyState: Story = {
    decorators: [
        applicationConfig({
            providers: createShellProviders([])
        })
    ],
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        await expect(canvas.getByTestId('categories-empty-state')).toBeInTheDocument();
    }
};
