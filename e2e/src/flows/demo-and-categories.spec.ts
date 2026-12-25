import { expect, test } from '@playwright/test';

test.describe('Categories CRUD & Sign-In Smoke', () => {
    test('loads /categories page and creates a new category', async ({ page }) => {
        await page.goto('/categories');
        await page.waitForLoadState('domcontentloaded');

        await expect(page.getByRole('heading', { name: /Categories/i }).first()).toBeVisible({
            timeout: 15_000
        });

        const newBtn = page.getByRole('button', { name: /New Category|Add Category/i }).first();
        await expect(newBtn).toBeVisible();
        await newBtn.click();

        const nameInput = page
            .locator('#category-name-input')
            .or(page.getByLabel(/Category Name/i));
        await expect(nameInput.first()).toBeVisible();
        await nameInput.first().fill('E2E Hobbies');

        const saveBtn = page
            .getByRole('button', { name: /Create Category|Save Category|^Save$/i })
            .first();
        await saveBtn.click();

        await expect(page.getByText('E2E Hobbies')).toBeVisible({ timeout: 10_000 });
    });

    test('shows Try Demo Mode option on /sign-in', async ({ page }) => {
        await page.goto('/sign-in');
        await page.waitForLoadState('domcontentloaded');

        await expect(page.getByRole('button', { name: /Try Demo Mode/i })).toBeVisible({
            timeout: 10_000
        });
    });
});
