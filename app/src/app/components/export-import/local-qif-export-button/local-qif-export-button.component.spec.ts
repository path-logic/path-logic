import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import {
    AccountType,
    TransactionStatus,
    type IAccount,
    type ICategory,
    type ITransaction
} from '@core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LedgerStore } from '../../../services/ledger-store/ledger.store';
import {
    LocalQifExportButtonComponent,
    type ILocalQifExportResult
} from './local-qif-export-button.component';

describe('LocalQifExportButtonComponent', () => {
    let fixture: ComponentFixture<LocalQifExportButtonComponent>;
    let component: LocalQifExportButtonComponent;

    const mockAccounts = signal<Array<IAccount>>([]);
    const mockTransactions = signal<Array<ITransaction>>([]);
    const mockCategories = signal<Array<ICategory>>([]);

    const sampleAccounts: Array<IAccount> = [
        {
            id: 'acc-checking',
            name: 'Main Checking',
            type: AccountType.Checking,
            institutionName: 'Chase',
            clearedBalance: 250000,
            pendingBalance: 250000,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        },
        {
            id: 'acc-credit',
            name: 'Sapphire Card',
            type: AccountType.Credit,
            institutionName: 'Chase',
            clearedBalance: -18500,
            pendingBalance: -18500,
            isActive: true,
            deletedAt: null,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        }
    ];

    const sampleCategories: Array<ICategory> = [
        {
            id: 'cat-food',
            parentId: null,
            name: 'Food & Dining',
            description: null,
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        },
        {
            id: 'cat-groceries',
            parentId: 'cat-food',
            name: 'Groceries',
            description: null,
            isActive: true,
            createdAt: '2026-01-01T00:00:00Z',
            updatedAt: '2026-01-01T00:00:00Z'
        }
    ];

    const sampleTransactions: Array<ITransaction> = [
        {
            id: 'tx-1',
            accountId: 'acc-checking',
            payeeId: 'payee-1',
            date: '2026-03-15',
            payee: 'Employer Payroll',
            memo: 'Direct deposit',
            totalAmount: 250000,
            status: TransactionStatus.Cleared,
            splits: [
                {
                    id: 'split-1',
                    categoryId: null,
                    memo: 'Net pay',
                    amount: 250000
                }
            ],
            checkNumber: null,
            importHash: 'hash-1',
            createdAt: '2026-03-15T00:00:00Z',
            updatedAt: '2026-03-15T00:00:00Z'
        },
        {
            id: 'tx-2',
            accountId: 'acc-credit',
            payeeId: 'payee-2',
            date: '2026-03-16',
            payee: 'Whole Foods',
            memo: 'Weekly produce',
            totalAmount: -18500,
            status: TransactionStatus.Cleared,
            splits: [
                {
                    id: 'split-2',
                    categoryId: 'cat-groceries',
                    memo: 'Groceries',
                    amount: -18500
                }
            ],
            checkNumber: null,
            importHash: 'hash-2',
            createdAt: '2026-03-16T00:00:00Z',
            updatedAt: '2026-03-16T00:00:00Z'
        }
    ];

    beforeEach(async () => {
        mockAccounts.set([...sampleAccounts]);
        mockTransactions.set([...sampleTransactions]);
        mockCategories.set([...sampleCategories]);

        await TestBed.configureTestingModule({
            imports: [LocalQifExportButtonComponent],
            providers: [
                {
                    provide: LedgerStore,
                    useValue: {
                        accounts: mockAccounts,
                        transactions: mockTransactions,
                        categories: mockCategories
                    }
                }
            ]
        }).compileComponents();

        fixture = TestBed.createComponent(LocalQifExportButtonComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('creates the component and enables export when active accounts exist', () => {
        expect(component).toBeTruthy();
        expect(component.canExport()).toBe(true);
    });

    it('disables the download button when there are no active accounts', () => {
        mockAccounts.set([]);
        fixture.detectChanges();

        expect(component.canExport()).toBe(false);
        const btn = fixture.nativeElement.querySelector(
            '[data-testid="local-qif-download-btn"]'
        ) as HTMLButtonElement;
        expect(btn.disabled).toBe(true);
    });

    it('exports a single specified accountId with human-readable hierarchical category names', () => {
        fixture.componentRef.setInput('accountId', 'acc-credit');
        fixture.detectChanges();

        const payload = component.buildQifPayload();
        expect(payload.transactionCount).toBe(1);
        expect(payload.filename).toMatch(/^path-logic-sapphire-card-\d{4}-\d{2}-\d{2}\.qif$/);
        expect(payload.content).toContain('!Account');
        expect(payload.content).toContain('NSapphire Card');
        expect(payload.content).toContain('!Type:CCard');
        expect(payload.content).toContain('PWhole Foods');
        expect(payload.content).toContain('T-185.00');
        expect(payload.content).toContain('LFood & Dining:Groceries');
        expect(payload.content).not.toContain('NMain Checking');
    });

    it('exports all active accounts into a combined .qif Blob and triggers browser download when accountId is omitted', () => {
        const createUrlSpy = vi
            .spyOn(URL, 'createObjectURL')
            .mockReturnValue('blob:http://localhost/mock-qif');
        const revokeUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
        const anchorClickSpy = vi
            .spyOn(HTMLAnchorElement.prototype, 'click')
            .mockImplementation(() => {});

        const emitted: Array<ILocalQifExportResult> = [];
        component.exported.subscribe(res => emitted.push(res));

        const btn = fixture.nativeElement.querySelector(
            '[data-testid="local-qif-download-btn"]'
        ) as HTMLButtonElement;
        btn.click();
        fixture.detectChanges();

        expect(createUrlSpy).toHaveBeenCalledTimes(1);
        const passedBlob = createUrlSpy.mock.calls[0]?.[0] as Blob;
        expect(passedBlob instanceof Blob).toBe(true);
        expect(passedBlob.size).toBeGreaterThan(0);
        expect(anchorClickSpy).toHaveBeenCalledTimes(1);
        expect(revokeUrlSpy).toHaveBeenCalledWith('blob:http://localhost/mock-qif');

        expect(emitted.length).toBe(1);
        expect(emitted[0]?.accountCount).toBe(2);
        expect(emitted[0]?.transactionCount).toBe(2);
        expect(emitted[0]?.filename).toMatch(/^path-logic-all-accounts-\d{4}-\d{2}-\d{2}\.qif$/);
        expect(fixture.nativeElement.textContent).toContain('Downloaded .QIF');
    });

    it('filters by selected account when showAccountSelector is enabled', () => {
        fixture.componentRef.setInput('showAccountSelector', true);
        fixture.detectChanges();

        const selectEl = fixture.nativeElement.querySelector(
            '[data-testid="local-qif-account-select"]'
        ) as HTMLSelectElement;
        expect(selectEl).not.toBeNull();

        selectEl.value = 'acc-checking';
        selectEl.dispatchEvent(new Event('change'));
        fixture.detectChanges();

        const payload = component.buildQifPayload();
        expect(payload.transactionCount).toBe(1);
        expect(payload.content).toContain('NMain Checking');
        expect(payload.content).not.toContain('NSapphire Card');
    });
});
