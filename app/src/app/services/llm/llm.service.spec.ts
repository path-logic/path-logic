import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UserSettingsStore } from '../user-settings-store/user-settings.store';
import { LlmProvider, LlmService } from './llm.service';

describe('LlmService', () => {
    let service: LlmService;
    let settingsMap: Record<string, string | undefined>;
    let fetchSpy: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        settingsMap = {};
        const mockSettingsStore = {
            getSetting: vi.fn((key: string) => settingsMap[key]),
            updateSetting: vi.fn((key: string, val: string) => {
                settingsMap[key] = val;
                return Promise.resolve();
            })
        };

        TestBed.configureTestingModule({
            providers: [LlmService, { provide: UserSettingsStore, useValue: mockSettingsStore }]
        });

        service = TestBed.inject(LlmService);
        fetchSpy = vi.spyOn(globalThis, 'fetch');
    });

    afterEach(() => {
        fetchSpy.mockRestore();
    });

    it('uses valid default model IDs for Gemini, Anthropic, and OpenAI', () => {
        settingsMap['aiProvider'] = LlmProvider.Gemini;
        expect(service.selectedModel()).toBe('gemini-2.5-flash');

        settingsMap['aiProvider'] = LlmProvider.Anthropic;
        expect(service.selectedModel()).toBe('claude-sonnet-4-20250514');

        settingsMap['aiProvider'] = LlmProvider.OpenAI;
        expect(service.selectedModel()).toBe('gpt-4o-mini');
    });

    it('sends Gemini API key in x-goog-api-key header instead of query string and attaches AbortSignal', async () => {
        settingsMap['aiProvider'] = LlmProvider.Gemini;
        settingsMap['geminiApiKey'] = 'AIzaSyTestSecretKey';

        fetchSpy.mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    candidates: [{ content: { parts: [{ text: 'Hello from Gemini' }] } }]
                }),
                { status: 200, headers: { 'Content-Type': 'application/json' } }
            )
        );

        const result = await service.generateContent('Say hi');
        expect(result).toBe('Hello from Gemini');

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as [string, RequestInit];
        expect(calledUrl).not.toContain('key=');
        expect(calledUrl).toContain('gemini-2.5-flash:generateContent');
        expect((calledInit.headers as Record<string, string>)['x-goog-api-key']).toBe(
            'AIzaSyTestSecretKey'
        );
        expect(calledInit.signal).toBeInstanceOf(AbortSignal);
    });
});
