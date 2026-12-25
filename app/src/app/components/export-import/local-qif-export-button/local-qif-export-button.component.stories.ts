import { signal } from '@angular/core';
import {
    AccountType,
    TransactionStatus,
    type IAccount,
    type ICategory,
    type ITransaction
} from '@core';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular';
import { expect, within } from 'storybook/test';

import { LedgerStore } from '../../../services/ledger-store/ledger.store';
import {
    LocalQifButtonVariant,
    LocalQifExportButtonComponent
} from './local-qif-export-button.component';

const storyAccounts: Array<IAccount> = [
    {
        id: 'acc-checking',
        name: 'Premier Checking',
        type: AccountType.Checking,
        institutionName: 'Chase Bank',
        clearedBalance: 425000,
        pendingBalance: 425000,
        isActive: true,
        deletedAt: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    },
    {
        id: 'acc-savings',
        name: 'High-Yield Reserve',
        type: AccountType.Savings,
        institutionName: 'Ally Bank',
        clearedBalance: 1500000,
        pendingBalance: 1500000,
        isActive: true,
        deletedAt: null,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    }
];

const storyCategories: Array<ICategory> = [
    {
        id: 'cat-income',
        parentId: null,
        name: 'Income',
        description: null,
        isActive: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z'
    }
];

const storyTransactions: Array<ITransaction> = [
    {
        id: 'tx-story-1',
        accountId: 'acc-checking',
        payeeId: 'payee-1',
        date: '2026-03-10',
        payee: 'Apex Payroll',
        memo: 'Biweekly salary',
        totalAmount: 425000,
        status: TransactionStatus.Cleared,
        splits: [
            {
                id: 'split-story-1',
                categoryId: 'cat-income',
                memo: 'Salary',
                amount: 425000
            }
        ],
        checkNumber: null,
        importHash: 'hash-story-1',
        createdAt: '2026-03-10T00:00:00Z',
        updatedAt: '2026-03-10T00:00:00Z'
    }
];

const createMockLedgerStore = (accounts: Array<IAccount> = storyAccounts) => ({
    accounts: signal<Array<IAccount>>(accounts),
    transactions: signal<Array<ITransaction>>(storyTransactions),
    categories: signal<Array<ICategory>>(storyCategories)
});

const meta: Meta<LocalQifExportButtonComponent> = {
    title: 'ExportImport/LocalQifExportButtonComponent',
    component: LocalQifExportButtonComponent,
    tags: ['autodocs'],
    parameters: {
        layout: 'padded'
    }
};

export default meta;
type Story = StoryObj<LocalQifExportButtonComponent>;

export const SingleButtonAllAccounts: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: LedgerStore, useValue: createMockLedgerStore() }]
        })
    ],
    args: {
        showAccountSelector: false,
        label: 'Download Local .QIF',
        variant: LocalQifButtonVariant.Outline
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const btn = canvas.getByRole('button', { name: /Download Local \.QIF/i });
        await expect(btn).toBeInTheDocument();
        await expect(btn).not.toBeDisabled();
    }
};

export const WithAccountSelector: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: LedgerStore, useValue: createMockLedgerStore() }]
        })
    ],
    args: {
        showAccountSelector: true,
        label: 'Download Local .QIF',
        variant: LocalQifButtonVariant.Primary
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const select = canvas.getByLabelText(/Account to export as QIF/i);
        await expect(select).toBeInTheDocument();
        const btn = canvas.getByRole('button', { name: /Download Local \.QIF/i });
        await expect(btn).not.toBeDisabled();
    }
};

export const EmptyNoAccounts: Story = {
    decorators: [
        applicationConfig({
            providers: [{ provide: LedgerStore, useValue: createMockLedgerStore([]) }]
        })
    ],
    args: {
        showAccountSelector: true
    },
    play: async ({ canvasElement }) => {
        const canvas = within(canvasElement);
        const btn = canvas.getByRole('button', { name: /Download Local \.QIF/i });
        await expect(btn).toBeDisabled();
        await expect(
            canvas.getByText(/No active accounts available to export yet\./i)
        ).toBeInTheDocument();
    }
};
