import { z } from 'zod'
import { redactor } from './redactor'
import { SecurityAuthorizer } from '../security/authorizer'

export enum Provider {
  Anthropic = 'anthropic',
  OpenAI = 'openai',
  Ollama = 'ollama',
}

export interface LLMConfig {
  provider: Provider
  apiKey?: string
  baseUrl?: string
  model: string
  temperature?: number
  maxTokens?: number
  timeoutMs?: number
  retries?: number
}

export interface LLMOutput<T = unknown> {
  success: boolean
  data?: T
  rawText?: string
  error?: string
  tokensUsed?: number
  cost?: number
}

export interface ProviderInterface {
  generate<T>(systemPrompt: string, userPrompt: string, config: LLMConfig, schema?: z.ZodType<T>): Promise<LLMOutput<T>>
  redact(text: string): string
  estimateTokens(text: string): number
}

export const LLMOutputSchema = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z.string().optional(),
  tokensUsed: z.number().optional(),
  cost: z.number().optional(),
})

export type LLMRegeneratedOutput = z.infer<typeof LLMOutputSchema>

export class LLMClient implements ProviderInterface {
  redact(text: string): string {
    return SecurityAuthorizer.redactSecrets(redactor.redact(text))
  }

  estimateTokens(text: string): number {
    return Math.ceil(text.length / 4)
  }

  async generate<T>(
    systemPrompt: string,
    userPrompt: string,
    config: LLMConfig,
    schema?: z.ZodType<T>
  ): Promise<LLMOutput<T>> {
    const cleanSystem = this.redact(SecurityAuthorizer.sanitizeUntrustedText(systemPrompt))
    const cleanUser = this.redact(SecurityAuthorizer.sanitizeUntrustedText(userPrompt))
    const timeoutMs = config.timeoutMs ?? 10000

    try {
      if (config.provider === Provider.Anthropic) {
        return await this.callAnthropic(cleanSystem, cleanUser, config, schema, timeoutMs)
      } else {
        return await this.callOpenAICompatible(cleanSystem, cleanUser, config, schema, timeoutMs)
      }
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  private async callOpenAICompatible<T>(
    systemPrompt: string,
    userPrompt: string,
    config: LLMConfig,
    schema: z.ZodType<T> | undefined,
    timeoutMs: number
  ): Promise<LLMOutput<T>> {
    const baseUrl = config.baseUrl || (config.provider === Provider.Ollama ? 'http://localhost:11434/v1' : 'https://api.openai.com/v1')
    const url = `${baseUrl.replace(/\/$/, '')}/chat/completions`

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (config.apiKey) {
      headers['Authorization'] = `Bearer ${config.apiKey}`
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          temperature: config.temperature ?? 0.1,
          max_tokens: config.maxTokens ?? 1000,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const errText = await response.text()
        return { success: false, error: `HTTP ${response.status}: ${errText}` }
      }

      const json = await response.json()
      const content = json.choices?.[0]?.message?.content ?? ''
      const tokensUsed = (json.usage?.total_tokens as number) ?? this.estimateTokens(content)

      return this.parseStructuredOutput(content, schema, tokensUsed)
    } finally {
      clearTimeout(timer)
    }
  }

  private async callAnthropic<T>(
    systemPrompt: string,
    userPrompt: string,
    config: LLMConfig,
    schema: z.ZodType<T> | undefined,
    timeoutMs: number
  ): Promise<LLMOutput<T>> {
    const baseUrl = (config.baseUrl || 'https://api.anthropic.com').replace(/\/$/, '')
    const url = baseUrl.endsWith('/v1/messages') ? baseUrl : `${baseUrl}/v1/messages`
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    }
    if (config.apiKey) {
      headers['x-api-key'] = config.apiKey
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          max_tokens: config.maxTokens ?? 1000,
          temperature: config.temperature ?? 0.1,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        const errText = await response.text()
        return { success: false, error: `HTTP ${response.status}: ${errText}` }
      }

      const json = await response.json()
      const content = json.content?.[0]?.text ?? ''
      const tokensUsed = ((json.usage?.input_tokens ?? 0) + (json.usage?.output_tokens ?? 0)) || this.estimateTokens(content)

      return this.parseStructuredOutput(content, schema, tokensUsed)
    } finally {
      clearTimeout(timer)
    }
  }

  private parseStructuredOutput<T>(
    content: string,
    schema: z.ZodType<T> | undefined,
    tokensUsed: number
  ): LLMOutput<T> {
    const trimmed = content.trim()
    const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i)
    const braceMatch = trimmed.match(/(\{[\s\S]*\})/)
    const candidates = [trimmed, fencedMatch?.[1], braceMatch?.[1]].filter(
      (c): c is string => Boolean(c && c.trim())
    )

    for (const rawJson of candidates) {
      try {
        const parsed = JSON.parse(rawJson)
        if (schema) {
          const validated = schema.safeParse(parsed)
          if (validated.success) {
            return { success: true, data: validated.data, rawText: content, tokensUsed }
          } else {
            return { success: false, error: `Schema validation failed: ${validated.error.message}`, rawText: content, tokensUsed }
          }
        }
        return { success: true, data: parsed as T, rawText: content, tokensUsed }
      } catch {
        // try next candidate
      }
    }
    return { success: false, error: 'Failed to parse JSON response', rawText: content, tokensUsed }
  }
}

export const defaultLLMClient = new LLMClient()
