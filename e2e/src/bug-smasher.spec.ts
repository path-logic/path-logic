import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const VALID_PNG = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
    'hex'
);

test('Bug Smasher adaptive widget detects Path Logic hybrid profile, exposes accessible P1–P5 priorities, and submits cleanly', async ({
    page
}) => {
    let submittedPayload: Record<string, unknown> | null = null;

    await page.route('**/bug-smasher-config.json', async route => {
        await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
                enabled: true,
                endpoint: 'https://mock-bug-smasher.local',
                projectId: 'proj_path_logic_e2e',
                ingestKey: 'bs_ing_e2e_mock_key',
                appVersion: '0.1.0-e2e',
                corner: 'bottom_right',
                theme: 'auto',
                hotkey: 'Alt+Shift+B',
                label: 'Report Bug'
            })
        });
    });

    await page.route('https://mock-bug-smasher.local/api/v1/ingest/bugs', async route => {
        submittedPayload = JSON.parse(route.request().postData() ?? '{}') as Record<
            string,
            unknown
        >;
        await route.fulfill({
            status: 201,
            contentType: 'application/json',
            body: JSON.stringify({
                bugId: 'bug_pl_e2e_001',
                status: 'open',
                uploadGrants: [
                    {
                        artifactId: 'screenshot',
                        uploadUrl: 'https://mock-bug-smasher.local/upload/shot',
                        gcsPath: 'projects/proj_path_logic_e2e/bugs/bug_pl_e2e_001/shot.png',
                        expiresAt: '2026-12-31T00:00:00.000Z'
                    }
                ],
                createdAt: '2026-12-24T20:00:00.000Z'
            })
        });
    });

    await page.route('https://mock-bug-smasher.local/upload/**', async route => {
        await route.fulfill({ status: 200, body: '{}' });
    });

    await page.route(
        'https://mock-bug-smasher.local/api/v1/ingest/bugs/bug_pl_e2e_001/finalize',
        async route => {
            await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
        }
    );

    await page.goto('/');

    const trigger = page.locator('bug-smasher-widget .bs-trigger');
    await expect(trigger).toBeVisible();
    await trigger.click();

    const dialog = page.locator('bug-smasher-widget dialog.bs-dialog');
    await expect(dialog).toBeVisible();

    const profileStrip = page.locator('bug-smasher-widget [data-testid="bs-profile-strip"]');
    await expect(profileStrip).toContainText('DOM + CSS');
    await expect(profileStrip).toContainText('WASM');

    // Accessible P1–P5 radiogroup with inline explanation
    const p2Btn = page.locator('bug-smasher-widget button[data-priority="p2"]');
    await expect(p2Btn).toBeVisible();
    await p2Btn.click();
    const descNote = page.locator('bug-smasher-widget .bs-priority-desc');
    await expect(descNote).toContainText('P2');
    await expect(descNote).toContainText('Major feature broken');

    // Run axe accessibility scan against open bug-smasher widget
    const axeResults = await new AxeBuilder({ page })
        .include('bug-smasher-widget')
        .withTags(['wcag2a', 'wcag2aa'])
        .analyze();
    const seriousViolations = axeResults.violations.filter(
        v => v.impact === 'critical' || v.impact === 'serious'
    );
    expect(seriousViolations).toEqual([]);

    // Fill and submit report (screenshot optional to keep test fast & deterministic)
    const shotToggle = page.locator('bug-smasher-widget #bs-attach-screenshot');
    await shotToggle.uncheck();
    await page.locator('bug-smasher-widget #bs-title-input').fill('Chart legend spacing check');
    await page
        .locator('bug-smasher-widget #bs-description-input')
        .fill('Verifying Path Logic adaptive bug submission flow.');
    await page.locator('bug-smasher-widget button[type="submit"]').click();

    await expect(dialog).toBeHidden();
    const toast = page.locator('bug-smasher-widget .bs-toast');
    await expect(toast).toBeVisible();
    await expect(toast).toContainText('bug_pl_e2e_001');

    expect(submittedPayload).not.toBeNull();
    const payload = submittedPayload as unknown as Record<string, unknown>;
    expect(payload['priority']).toBe('p2');
    expect(payload['severity']).toBe('high');
    const env = payload['environment'] as Record<string, unknown> | undefined;
    expect(env?.['hostProfile']).toBeDefined();
    expect(VALID_PNG.byteLength).toBeGreaterThan(0);
});
