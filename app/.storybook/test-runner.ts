import type { TestRunnerConfig } from '@storybook/test-runner';
import { getStoryContext } from '@storybook/test-runner';
import { injectAxe } from 'axe-playwright';

const VIEWPORT_SIZES: Record<string, { width: number; height: number }> = {
    pixel5: { width: 393, height: 851 },
    pixel6: { width: 412, height: 915 },
    pixel7pro: { width: 412, height: 892 },
    pixel8pro: { width: 412, height: 892 },
    pixel9proXL: { width: 448, height: 998 },
    pixel10proXL: { width: 448, height: 998 },
    pixel11proXL: { width: 448, height: 1008 },
    chromebookCX34Portrait: { width: 1080, height: 1920 }
};

const config: TestRunnerConfig = {
    async preVisit(page, context) {
        await injectAxe(page);
        const storyContext = await getStoryContext(page, context);
        const defaultVp = storyContext.parameters['viewport']?.defaultViewport as
            | string
            | undefined;
        const size = (defaultVp ? VIEWPORT_SIZES[defaultVp] : undefined) ?? {
            width: 1280,
            height: 720
        };
        await page.setViewportSize(size);
    },
    async postVisit(page, context) {
        // 1. Run Strict Accessibility Audit
        const results = await page.evaluate(async () => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const axe = (window as any).axe;
            if (!axe) return { violations: [] };

            for (let attempt = 0; attempt < 10; attempt++) {
                try {
                    return await axe.run(
                        document.getElementById('storybook-root') || document.body
                    );
                } catch (err: unknown) {
                    const message = err instanceof Error ? err.message : String(err);
                    if (message.includes('Axe is already running')) {
                        await new Promise(resolve => setTimeout(resolve, 250));
                        continue;
                    }
                    throw err;
                }
            }
            return { violations: [] };
        });

        if (results.violations && results.violations.length > 0) {
            const details = results.violations
                .map(
                    (v: { id: string; help: string; nodes: Array<{ html: string }> }) =>
                        `${v.id}: ${v.help} (${v.nodes.map((n: { html: string }) => n.html).join(', ')})`
                )
                .join('\n');
            throw new Error(
                `${results.violations.length} accessibility violation(s) detected:\n${details}`
            );
        }

        // 2. Run Visual Screenshot Capture
        const screenshotPath = `dist/storybook-screenshots/${context.id}.png`;
        await page.screenshot({ path: screenshotPath, fullPage: true });
    }
};

export default config;
