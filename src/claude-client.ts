import AnthropicClient from '@anthropic-ai/sdk'
import { config } from './config.js'

export const anthropic = new AnthropicClient({
  apiKey: config.anthropic.apiKey,
  baseURL: config.anthropic.baseUrl,
})
