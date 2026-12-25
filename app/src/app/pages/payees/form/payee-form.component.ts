import { CommonModule } from '@angular/common';
import type { OnInit } from '@angular/core';
import {
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    effect,
    inject,
    input,
    signal,
    untracked
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';

import { AppShellComponent } from '../../../components/layout/app-shell/app-shell.component';
import type { IPayee } from '../../../core/domain/types';
import { LedgerStore } from '../../../services/ledger-store/ledger.store';

@Component({
    selector: 'payee-form',
    standalone: true,
    imports: [CommonModule, FormsModule, RouterModule, AppShellComponent],
    templateUrl: './payee-form.component.html',
    changeDetection: ChangeDetectionStrategy.OnPush
})
export class PayeeFormComponent implements OnInit {
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    readonly ledgerStore = inject(LedgerStore);

    private loadedPayeeId: string | null = null;

    // Optional input if embedded in a desktop modal
    readonly initialPayee = input<IPayee | null | undefined>(null);

    // Form signals
    readonly payeeId = signal<string | null>(null);
    readonly name = signal<string>('');
    readonly defaultCategoryId = signal<string>('');
    readonly address = signal<string>('');
    readonly city = signal<string>('');
    readonly state = signal<string>('');
    readonly zipCode = signal<string>('');
    readonly phone = signal<string>('');
    readonly website = signal<string>('');
    readonly notes = signal<string>('');
    readonly isSubmitting = signal<boolean>(false);
    readonly errorMessage = signal<string | null>(null);

    // Computed states
    readonly isEditMode = computed(() => !!this.payeeId());
    readonly categories = computed(() => this.ledgerStore.categories());

    constructor() {
        effect(() => {
            const raw = this.initialPayee;
            const inputPayee =
                typeof raw === 'function'
                    ? (raw as () => IPayee | null | undefined)()
                    : (raw as unknown as IPayee | null);
            if (inputPayee && this.loadedPayeeId !== inputPayee.id) {
                untracked(() => {
                    this.loadPayee(inputPayee);
                });
                return;
            }

            const targetId = this.payeeId();
            const payees = this.ledgerStore.payees();
            if (targetId && this.loadedPayeeId !== targetId) {
                const existing = payees.find(p => p.id === targetId);
                if (existing) {
                    untracked(() => {
                        this.loadPayee(existing);
                    });
                }
            }
        });
    }

    ngOnInit(): void {
        const raw = this.initialPayee;
        const inputPayee =
            typeof raw === 'function'
                ? (raw as () => IPayee | null | undefined)()
                : (raw as unknown as IPayee | null);
        if (inputPayee) {
            this.loadPayee(inputPayee);
            return;
        }

        // Check route params
        this.route.paramMap?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
            const id = params.get('id');
            if (id) {
                if (this.payeeId() !== id) {
                    this.loadedPayeeId = null;
                    this.payeeId.set(id);
                }
                const existing = this.ledgerStore.payees().find(p => p.id === id);
                if (existing && this.loadedPayeeId !== existing.id) {
                    this.loadPayee(existing);
                }
            }
        });

        // Check query params for initial values
        this.route.queryParams?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(qParams => {
            if (!this.payeeId()) {
                if (qParams['name']) {
                    this.name.set(qParams['name']);
                }
                if (qParams['defaultCategoryId']) {
                    this.defaultCategoryId.set(qParams['defaultCategoryId']);
                }
            }
        });
    }

    loadPayee(payee: IPayee): void {
        this.loadedPayeeId = payee.id;
        this.payeeId.set(payee.id);
        this.name.set(payee.name || '');
        this.defaultCategoryId.set(payee.defaultCategoryId || '');
        this.address.set(payee.address || '');
        this.city.set(payee.city || '');
        this.state.set(payee.state || '');
        this.zipCode.set(payee.zipCode || '');
        this.phone.set(payee.phone || '');
        this.website.set(payee.website || '');
        this.notes.set(payee.notes || '');
    }

    async handleSave(): Promise<void> {
        const trimmedName = this.name().trim();
        if (!trimmedName) {
            this.errorMessage.set('Name is required');
            return;
        }

        this.isSubmitting.set(true);
        this.errorMessage.set(null);

        try {
            const currentId = this.payeeId();
            const now = new Date().toISOString();
            const addressVal = this.address().trim() || null;
            const cityVal = this.city().trim() || null;
            const stateVal = this.state().trim() || null;
            const zipVal = this.zipCode().trim() || null;
            const phoneVal = this.phone().trim() || null;
            const websiteVal = this.website().trim() || null;
            const categoryVal = this.defaultCategoryId().trim() || null;
            const notesVal = this.notes().trim() || null;

            if (currentId) {
                const existing = this.ledgerStore.payees().find(p => p.id === currentId);
                const updatedPayee: IPayee = {
                    id: currentId,
                    name: trimmedName,
                    defaultCategoryId: categoryVal,
                    notes: notesVal,
                    address: addressVal,
                    city: cityVal,
                    state: stateVal,
                    zipCode: zipVal,
                    latitude: existing?.latitude ?? null,
                    longitude: existing?.longitude ?? null,
                    website: websiteVal,
                    phone: phoneVal,
                    createdAt: existing?.createdAt || now,
                    updatedAt: now
                };
                await this.ledgerStore.updatePayee(updatedPayee);
            } else {
                const created = await this.ledgerStore.getOrCreatePayee(trimmedName);
                const hasDetails = Boolean(
                    categoryVal ||
                        notesVal ||
                        addressVal ||
                        cityVal ||
                        stateVal ||
                        zipVal ||
                        phoneVal ||
                        websiteVal
                );
                if (hasDetails) {
                    await this.ledgerStore.updatePayee({
                        ...created,
                        defaultCategoryId: categoryVal,
                        address: addressVal,
                        city: cityVal,
                        state: stateVal,
                        zipCode: zipVal,
                        phone: phoneVal,
                        website: websiteVal,
                        notes: notesVal,
                        updatedAt: now
                    });
                }
            }

            void this.router.navigate(['/payees']);
        } catch (err: unknown) {
            console.error('Failed to save payee:', err);
            this.errorMessage.set('Failed to save payee. Please check your data and try again.');
        } finally {
            this.isSubmitting.set(false);
        }
    }

    handleCancel(): void {
        void this.router.navigate(['/payees']);
    }
}
