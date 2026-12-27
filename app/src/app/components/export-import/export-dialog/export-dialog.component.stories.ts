import { type OnInit, Component, signal, ViewChild } from '@angular/core';
import type { Meta, StoryObj } from '@storybook/angular';
import { applicationConfig, moduleMetadata } from '@storybook/angular';
import { MessageService } from 'primeng/api';
import { expect, userEvent, within } from 'storybook/test';
import { ImportExportService } from '../../../services/import-export/import-export.service';
import { ExportDialogComponent } from './export-dialog.component';

@Component({
    selector: 'story-export-dialog-exporting',
    imports: [ExportDialogComponent],
    template: `<app-export-dialog [visible]="true" />`
})
export class ExportDialogExportingHostComponent implements OnInit {
    @ViewChild(ExportDialogComponent, { static: true }) dialog!: ExportDialogComponent;
    ngOnInit(): void {
        this.dialog.isProcessing.set(true);
        this.dialog.statusMessage.set('Encrypting accounts and settings...');
    }
}

@Component({
    selector: 'story-export-dialog-error',
    imports: [ExportDialogComponent],
    template: `<app-export-dialog [visible]="true" />`
})
export class ExportDialogErrorHostComponent implements OnInit {
    @ViewChild(ExportDialogComponent, { static: true }) dialog!: ExportDialogComponent;
    ngOnInit(): void {
        this.dialog.isProcessing.set(false);
        this.dialog.statusMessage.set(
            'Export failed: Network error connecting to storage provider.'
        );
    }
}

const mockImportExportService = {
    isExporting: signal<boolean>(false),
    isImporting: signal<boolean>(false),
    isScanning: signal<boolean>(false),
    exportToGDrive: async (_passphrase: string): Promise<{ folderName: string }> => ({
        folderName: '20260912_01'
    }),
    scanGDriveExports: async (): Promise<Array<never>> => [],
    verifyExportFolder: async (): Promise<{ metadata: unknown; report: unknown }> => ({
        metadata: {},
        report: {}
    }),
    importGDriveExportPackage: async (): Promise<void> => {}
};

const meta: Meta<ExportDialogComponent> = {
    title: 'ExportImport/ExportDialogComponent',
    component: ExportDialogComponent,
    excludeStories: /.*HostComponent/,
    decorators: [
        applicationConfig({
            providers: [
                { provide: ImportExportService, useValue: mockImportExportService },
                MessageService
            ]
        })
    ],
    tags: ['autodocs'],
    parameters: {
        layout: 'centered'
    }
};

export default meta;
type Story = StoryObj<ExportDialogComponent>;

export const Default: Story = {
    args: {
        visible: true
    },
    play: async ({ canvasElement }): Promise<void> => {
        const body = within(canvasElement.ownerDocument.body);
        await expect(body.getByText(/Secure Encrypted Backup/i)).toBeInTheDocument();

        const input =
            canvasElement.ownerDocument.querySelector<HTMLInputElement>(
                '#export-passphrase input'
            ) || (body.getByLabelText(/Encryption Key Passphrase/i) as HTMLInputElement);
        await expect(input).toBeInTheDocument();
        await userEvent.type(input, 'securepassword123');

        const exportBtn = body.getByRole('button', { name: /Export Data Backup/i });
        await expect(exportBtn).toBeInTheDocument();
        await expect(exportBtn).not.toBeDisabled();
    }
};

export const ExportingState: Story = {
    args: {
        visible: true
    },
    decorators: [moduleMetadata({ imports: [ExportDialogExportingHostComponent] })],
    render: () => ({
        template: `<story-export-dialog-exporting />`
    }),
    play: async ({ canvasElement }): Promise<void> => {
        const body = within(canvasElement.ownerDocument.body);
        await expect(
            await body.findByText(/Encrypting accounts and settings\.\.\./i)
        ).toBeInTheDocument();
    }
};

export const ErrorState: Story = {
    args: {
        visible: true
    },
    decorators: [moduleMetadata({ imports: [ExportDialogErrorHostComponent] })],
    render: () => ({
        template: `<story-export-dialog-error />`
    }),
    play: async ({ canvasElement }): Promise<void> => {
        const body = within(canvasElement.ownerDocument.body);
        await expect(
            await body.findByText(/Export failed: Network error connecting to storage provider\./i)
        ).toBeInTheDocument();
    }
};
