import OpenAI from 'openai';
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { env } from '../env';
import {
  AIProvider, TokenUsage, TranslationRequest, TranslationResult, buildSystemPrompt, buildUserPrompt,
  parseTranslationResponse, translateWithLanguageGuard, validateTranslation,
} from './provider';

function toUsage(total?: number, input?: number, output?: number): TokenUsage | undefined {
  if (!total && !input && !output) return undefined;
  const inputTokens = Math.max(0, input ?? 0);
  const outputTokens = Math.max(0, output ?? 0);
  return {
    inputTokens,
    outputTokens,
    totalTokens: total ?? inputTokens + outputTokens,
  };
}

const MOCK_LABELS: Record<string, string> = {
  ar: '[نص تجريبي غير مترجم — وضع التطوير]',
  en: '[DEMO PLACEHOLDER - NOT REAL TRANSLATION]',
  fr: '[TEXTE DE DÉMONSTRATION - TRADUCTION NON RÉELLE]',
  es: '[TEXTO DE DEMOSTRACIÓN - TRADUCCIÓN NO REAL]',
  de: '[DEMO-TEXT - KEINE ECHTE ÜBERSETZUNG]',
};

const REAL_PROVIDER_CODES = ['gemini', 'deepseek', 'openai', 'anthropic'] as const;
type RealProviderCode = (typeof REAL_PROVIDER_CODES)[number];

function finishTranslation(
  request: TranslationRequest,
  raw: string,
  providerCode: string,
  model: string,
  usage?: TokenUsage,
): TranslationResult {
  const translations = parseTranslationResponse(raw, request.units.map((unit) => unit.blockId));
  const warnings: string[] = [];
  for (const unit of request.units) {
    const translated = translations.find((t) => t.blockId === unit.blockId)?.text ?? '';
    warnings.push(...validateTranslation(unit.text, translated).map((w) => `${unit.blockId}: ${w}`));
  }
  if (usage?.totalTokens) warnings.push(`tokens:${usage.totalTokens}`);
  return { translations, provider: providerCode, model, simulated: false, warnings, usage };
}

export class DevMockProvider implements AIProvider {
  readonly code = 'dev-mock';
  readonly model = 'mock-v1';
  readonly simulated = true;
  readonly configured = true;

  async translate(request: TranslationRequest): Promise<TranslationResult> {
    const label = MOCK_LABELS[request.targetLanguage] ?? `[DEV MOCK -> ${request.targetLanguage}]`;
    return {
      provider: this.code,
      model: this.model,
      simulated: true,
      warnings: ['Development mock output. This is not a real AI translation and must not be published as one.'],
      translations: request.units.map((unit) => ({
        blockId: unit.blockId,
        text: `${label}\nSource (${request.sourceLanguage}): ${unit.text}`,
      })),
    };
  }
}

export class OpenAIProvider implements AIProvider {
  readonly code = 'openai';
  readonly model = env.openaiModel;
  readonly simulated = false;
  readonly configured = Boolean(env.openaiKey);
  private readonly client = new OpenAI({ apiKey: env.openaiKey });

  async translate(request: TranslationRequest): Promise<TranslationResult> {
    const systemPrompt = buildSystemPrompt(request);
    const userPrompt = buildUserPrompt(request);
    return translateWithLanguageGuard(request, async (correction) => {
      const response = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.2,
        max_tokens: 8000,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
          ...(correction ? [{ role: 'user' as const, content: correction }] : []),
        ],
      });
      const raw = response.choices[0]?.message?.content ?? '';
      return finishTranslation(request, raw, this.code, this.model,
        toUsage(response.usage?.total_tokens, response.usage?.prompt_tokens, response.usage?.completion_tokens));
    });
  }
}

export class DeepSeekProvider implements AIProvider {
  readonly code = 'deepseek';
  readonly model = env.deepseekModel;
  readonly simulated = false;
  readonly configured = Boolean(env.deepseekKey);
  private readonly client = new OpenAI({ apiKey: env.deepseekKey, baseURL: env.deepseekBaseUrl });

  async translate(request: TranslationRequest): Promise<TranslationResult> {
    const systemPrompt = buildSystemPrompt(request);
    const userPrompt = buildUserPrompt(request);
    return translateWithLanguageGuard(request, async (correction) => {
      const response = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0.2,
        max_tokens: 8000,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
          ...(correction ? [{ role: 'user' as const, content: correction }] : []),
        ],
      });
      const raw = response.choices[0]?.message?.content ?? '';
      return finishTranslation(request, raw, this.code, this.model,
        toUsage(response.usage?.total_tokens, response.usage?.prompt_tokens, response.usage?.completion_tokens));
    });
  }
}

export class AnthropicProvider implements AIProvider {
  readonly code = 'anthropic';
  readonly model = env.anthropicModel;
  readonly simulated = false;
  readonly configured = Boolean(env.anthropicKey);
  private readonly client = new Anthropic({ apiKey: env.anthropicKey });

  async translate(request: TranslationRequest): Promise<TranslationResult> {
    const systemPrompt = buildSystemPrompt(request);
    const userPrompt = buildUserPrompt(request);
    return translateWithLanguageGuard(request, async (correction) => {
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: 8000,
        temperature: 0.2,
        system: systemPrompt,
        messages: [{ role: 'user', content: correction ? `${userPrompt}\n\n${correction}` : userPrompt }],
      });
      const raw = response.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
      const input = response.usage?.input_tokens;
      const output = response.usage?.output_tokens;
      return finishTranslation(request, raw, this.code, this.model,
        toUsage(input !== undefined || output !== undefined ? (input ?? 0) + (output ?? 0) : undefined, input, output));
    });
  }
}

export class GeminiProvider implements AIProvider {
  readonly code = 'gemini';
  readonly model = env.geminiModel;
  readonly simulated = false;
  readonly configured = Boolean(env.geminiKey);
  private readonly client = new GoogleGenerativeAI(env.geminiKey);

  async translate(request: TranslationRequest): Promise<TranslationResult> {
    const prompt = `${buildSystemPrompt(request)}\n\n${buildUserPrompt(request)}`;
    const models = [this.model, ...env.geminiFallbackModels].filter((model, index, all) => model && all.indexOf(model) === index);
    const errors: string[] = [];
    for (const model of models) {
      try {
        // Bound each model attempt so a hung request falls through to the next
        // model instead of leaving the translation task stuck for minutes.
        // `translateWithLanguageGuard` retries once with a correction when the
        // model answers in a different language than the one requested.
        return await translateWithLanguageGuard(request, async (correction) => {
          const modelClient = this.client.getGenerativeModel(
            { model, generationConfig: { temperature: 0.2, maxOutputTokens: 8000 } },
            { timeout: 90_000 },
          );
          const response = await modelClient.generateContent(correction ? `${prompt}\n\n${correction}` : prompt);
          const raw = response.response.text();
          const metadata = response.response.usageMetadata;
          return finishTranslation(request, raw, this.code, model,
            toUsage(metadata?.totalTokenCount, metadata?.promptTokenCount, metadata?.candidatesTokenCount));
        });
      } catch (error) {
        errors.push(`${model}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    throw new Error(errors.join(' | '));
  }
}

export function getProvider(code: string): AIProvider {
  switch (code) {
    case 'openai': return new OpenAIProvider();
    case 'deepseek': return new DeepSeekProvider();
    case 'anthropic': return new AnthropicProvider();
    case 'gemini': return new GeminiProvider();
    case 'dev-mock':
    default: return new DevMockProvider();
  }
}

/**
 * Real-provider order used by the worker. dev-mock is intentionally never a fallback:
 * simulated output must not silently replace a real translation.
 */
export function getProviderChain(code: string): AIProvider[] {
  if (code === 'dev-mock') return [new DevMockProvider()];
  if (!(REAL_PROVIDER_CODES as readonly string[]).includes(code)) return [];

  const chain: AIProvider[] = [];
  const seen = new Set<string>();
  const add = (candidateCode: string) => {
    const provider = getProvider(candidateCode);
    if (provider.simulated || !provider.configured || seen.has(provider.code)) return;
    seen.add(provider.code);
    chain.push(provider);
  };

  add(code);
  for (const fallbackCode of [...env.providerFallback, ...REAL_PROVIDER_CODES]) add(fallbackCode);
  return chain;
}
