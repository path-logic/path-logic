import { signal } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { AccountType, type IAccount, type ICategory, type ITransaction } from '@core';
import { beforeEach, describe, expect, it } from 'vitest';

import { LedgerStore } from '../../../services/ledger-store/ledger.store';
import { LocalQifExportButtonComponent } from './local-qif-export-button.component';
import {
    EmptyNoAccounts,
    SingleButtonAllAccounts,
    WithAccountSelector
} from './local-qif-export-button.component.stories';

describe('LocalQifExportButtonComponent (Storybook Interaction Spec Wrapper)', () => {
    let fixture: ComponentFixture<LocalQifExportButtonComponent>;
    const mockAccounts = signal<Array<IAccount>>([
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
        }
    ]);

    beforeEach(async () => {
        mockAccounts.set([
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
            }
        ]);

        await TestBed.configureTestingModule({
            imports: [LocalQifExportButtonComponent],
            providers: [
                {
                    provide: LedgerStore,
                    useValue: {
                        accounts: mockAccounts,
                        transactions: signal<Array<ITransaction>>([]),
                        categories: signal<Array<ICategory>>([])
                    }
                }
            ]
        }).compileComponents();
    });

    it('executes SingleButtonAllAccounts story interaction test', async () => {
        fixture = TestBed.createComponent(LocalQifExportButtonComponent);
        fixture.detectChanges();

        await SingleButtonAllAccounts.play?.({ canvasElement: fixture.nativeElement } as any);
        expect(fixture.nativeElement.textContent).toContain('Download Local .QIF');
    });

    it('executes WithAccountSelector story interaction test', async () => {
        fixture = TestBed.createComponent(LocalQifExportButtonComponent);
        fixture.componentRef.setInput('showAccountSelector', true);
        fixture.detectChanges();

        await WithAccountSelector.play?.({ canvasElement: fixture.nativeElement } as any);
        expect(fixture.nativeElement.textContent).toContain('All Accounts');
    });

    it('executes EmptyNoAccounts story interaction test', async () => {
        mockAccounts.set([]);
        fixture = TestBed.createComponent(LocalQifExportButtonComponent);
        fixture.componentRef.setInput('showAccountSelector', true);
        fixture.detectChanges();

        await EmptyNoAccounts.play?.({ canvasElement: fixture.nativeElement } as any);
        expect(fixture.nativeElement.textContent).toContain(
            'No active accounts available to export yet.'
        );
    });
});
