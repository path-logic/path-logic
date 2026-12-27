import { signal } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { applicationConfig, moduleMetadata } from '@storybook/angular';
import { expect, within } from 'storybook/test';
import { AccountType, type Cents } from '../../../core/domain/types';
import type { IExportFolderSummary } from '../../../core/export-import';
import { ImportExportService } from '../../../services/import-export/import-export.service';
import { ExportManagerDialogComponent } from './export-manager-dialog.component';

const mockFolders: Array<IExportFolderSummary> = [
    {
        folderId: 'f1',
        folderName: '20260808_01',
        createdAt: '2026-08-08T16:07:18.000Z',
        metadata: {
            exportId: 'exp-1',
            createdAt: '2026-08-08T16:07:18.000Z',
            appVersion: '4.2-alpha',
            coreVersion: '1.0.0',
            accounts: [
                {
                    id: 'acc-1',
                    name: 'Main Checking',
                    type: AccountType.Checking,
                    snakeCaseFilename: 'checking',
                    transactionCount: 142,
                    balanceCents: 543210 as Cents,
                    sha256: 'abc'
                },
                {
                    id: 'acc-2',
                    name: 'High Yield Savings',
                    type: AccountType.Savings,
                    snakeCaseFilename: 'savings',
                    transactionCount: 28,
                    balanceCents: 1200000 as Cents,
                    sha256: 'def'
                }
            ],
            ancillaryFile: {
                filename: 'ancillary.json.enc',
                sha256: 'abc',
                algorithm: 'AES-GCM-256'
            },
            overallChecksum: 'checksum1'
        }
    },
    {
        folderId: 'f2',
        folderName: '20260808_02',
        createdAt: '2026-08-08T12:00:00.000Z',
        metadata: {
            exportId: 'exp-2',
            createdAt: '2026-08-08T12:00:00.000Z',
            appVersion: '4.2-alpha',
            coreVersion: '1.0.0',
            accounts: [
                {
                    id: 'acc-1',
                    name: 'Main Checking',
                    type: AccountType.Checking,
                    snakeCaseFilename: 'checking',
                    transactionCount: 140,
                    balanceCents: 530000 as Cents,
                    sha256: 'abc'
                }
            ],
            ancillaryFile: {
                filename: 'ancillary.json.enc',
                sha256: 'abc',
                algorithm: 'AES-GCM-256'
            },
            overallChecksum: 'checksum2'
        }
    }
];

interface IMockImportExportService {
    isExporting: ReturnType<typeof signal<boolean>>;
    isImporting: ReturnType<typeof signal<boolean>>;
    isScanning: ReturnType<typeof signal<boolean>>;
    scanGDriveExports: () => Promise<Array<IExportFolderSummary>>;
    deleteExportFolder: (folderId: string) => Promise<void>;
    cleanupExportsByPolicy: () => Promise<Array<string>>;
    consolidateSameDayExports: (
        dateStr: string
    ) => Promise<{ sourceFoldersCombined: Array<string>; targetFolderName: string }>;
}

const createMockImportExportService = (
    folders: Array<IExportFolderSummary>
): IMockImportExportService => ({
    isExporting: signal<boolean>(false),
    isImporting: signal<boolean>(false),
    isScanning: signal<boolean>(false),
    scanGDriveExports: async (): Promise<Array<IExportFolderSummary>> => folders,
    deleteExportFolder: async (): Promise<void> => undefined,
    cleanupExportsByPolicy: async (): Promise<Array<string>> => [],
    consolidateSameDayExports: async (
        dateStr: string
    ): Promise<{ sourceFoldersCombined: Array<string>; targetFolderName: string }> => ({
        sourceFoldersCombined: [],
        targetFolderName: `${dateStr}_01`
    })
});

const meta: Meta<ExportManagerDialogComponent> = {
    title: 'ExportImport/ExportManagerDialogComponent',
    component: ExportManagerDialogComponent,
    decorators: [
        applicationConfig({
            providers: [
                {
                    provide: ImportExportService,
                    useValue: createMockImportExportService(mockFolders)
                }
            ]
        }),
        moduleMetadata({
            imports: [ExportManagerDialogComponent]
        })
    ],
    tags: ['autodocs'],
    parameters: {
        layout: 'fullscreen'
    }
};

export default meta;
type Story = StoryObj<ExportManagerDialogComponent>;

export const Default: Story = {
    args: {
        visible: true
    },
    play: async ({ canvasElement }): Promise<void> => {
        const body = within(canvasElement.ownerDocument.body);
        const title = await body.findByText(/Manage Export Backups/i);
        await expect(title).toBeInTheDocument();
        await expect(await body.findByText(/20260808_01/i)).toBeInTheDocument();
    }
};

export const EmptyState: Story = {
    args: {
        visible: true
    },
    decorators: [
        applicationConfig({
            providers: [
                {
                    provide: ImportExportService,
                    useValue: createMockImportExportService([])
                }
            ]
        })
    ]
};

export const Mobile: Story = {
    args: {
        visible: true
    },
    parameters: {
        viewport: {
            defaultViewport: 'mobile1'
        }
    }
};

export const Tablet: Story = {
    args: {
        visible: true
    },
    parameters: {
        viewport: {
            defaultViewport: 'tablet'
        }
    }
};

export const DarkMode: Story = {
    args: {
        visible: true
    },
    globals: {
        theme: 'dark'
    }
};
