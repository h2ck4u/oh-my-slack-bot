import type { WebClient } from '@slack/web-api'
import { anthropic } from '../claude-client.js'
import { config } from '../config.js'
import { getThreadContext } from '../thread-context.js'
import { logger } from '../logger.js'
import { TOOLS, executeTool, toolEmoji } from '../tools.js'
import { isCancelled } from '../orchestrator.js'

export interface AgentConfig {
  name: string
  emoji: string
  systemPrompt: string
  useTools?: boolean
  revisionsEnabled?: boolean  // P0 이슈 발견 시 이전 에이전트에게 수정 요청
  maxRevisions?: number       // 최대 재검토 횟수 (기본 3)
}

const MAX_TOOL_ITERATIONS = 30

type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, string> }

type MessageParam =
  | { role: 'user'; content: string | Array<{ type: 'tool_result'; tool_use_id: string; content: string }> }
  | { role: 'assistant'; content: ContentBlock[] | string }

export async function runAgent(
  agentConfig: AgentConfig,
  task: string,
  channelId: string,
  threadTs: string,
  client: WebClient,
  onStatusUpdate?: (msg: string) => Promise<void>,
): Promise<string> {
  const context = await getThreadContext(client, channelId, threadTs)
  logger.debug(agentConfig.name, `thread context loaded`, { chars: context.length })

  const messages: MessageParam[] = []

  if (context) {
    messages.push({ role: 'user', content: `다음은 현재 슬랙 스레드의 대화 내용입니다:\n\n${context}` })
    messages.push({ role: 'assistant', content: '스레드 내용을 확인했습니다.' })
  }

  messages.push({ role: 'user', content: task })

  // 도구 없는 단순 호출 (Designer 등)
  if (!agentConfig.useTools) {
    logger.info(agentConfig.name, `calling Anthropic API (no tools)`, { model: config.anthropic.model })
    const response = await anthropic.messages.create({
      model: config.anthropic.model,
      max_tokens: 4096,
      system: agentConfig.systemPrompt,
      messages: messages as Parameters<typeof anthropic.messages.create>[0]['messages'],
    })
    return response.content[0].type === 'text' ? response.content[0].text : '응답 처리 실패'
  }

  // 에이전틱 루프 (tool use)
  logger.info(agentConfig.name, `starting agentic loop`, { model: config.anthropic.model, workspace: config.workspace })

  for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
    if (isCancelled(channelId)) {
      return '취소됨'
    }
    logger.info(agentConfig.name, `agentic iteration ${i + 1}`)

    const response = await anthropic.messages.create({
      model: config.anthropic.model,
      max_tokens: 8096,
      system: agentConfig.systemPrompt,
      tools: TOOLS as Parameters<typeof anthropic.messages.create>[0]['tools'],
      messages: messages as Parameters<typeof anthropic.messages.create>[0]['messages'],
    })

    const content = response.content as ContentBlock[]
    messages.push({ role: 'assistant', content })

    if (response.stop_reason === 'end_turn') {
      const text = content
        .filter((b): b is { type: 'text'; text: string } => b.type === 'text')
        .map((b) => b.text)
        .join('\n')
      return text || '작업 완료'
    }

    if (response.stop_reason === 'tool_use') {
      const toolUseBlocks = content.filter(
        (b): b is { type: 'tool_use'; id: string; name: string; input: Record<string, string> } =>
          b.type === 'tool_use',
      )

      const toolResults: Array<{ type: 'tool_result'; tool_use_id: string; content: string }> = []

      for (const toolUse of toolUseBlocks) {
        const label =
          toolUse.name === 'write_file'
            ? toolUse.input.path
            : toolUse.name === 'run_command'
              ? toolUse.input.command
              : toolUse.input.path ?? JSON.stringify(toolUse.input)

        logger.info(agentConfig.name, `tool: ${toolUse.name}`, { label })
        if (onStatusUpdate) {
          await onStatusUpdate(`${toolEmoji(toolUse.name)} \`${toolUse.name}\` ${label}`)
        }

        const result = await executeTool(toolUse.name, toolUse.input)
        toolResults.push({ type: 'tool_result', tool_use_id: toolUse.id, content: result })
      }

      messages.push({ role: 'user', content: toolResults })
    }
  }

  return `최대 반복 횟수(${MAX_TOOL_ITERATIONS}) 초과`
}

export async function postAgentMessage(
  agentConfig: AgentConfig,
  text: string,
  channelId: string,
  threadTs: string,
  client: WebClient,
): Promise<void> {
  const header = `${agentConfig.emoji} *${agentConfig.name}*`
  const chunks = splitIntoChunks(text, 2800)

  for (let i = 0; i < chunks.length; i++) {
    const prefix = i === 0 ? `${header}\n` : `${header} (계속 ${i + 1}/${chunks.length})\n`
    await client.chat.postMessage({
      channel: channelId,
      thread_ts: threadTs,
      text: prefix + chunks[i],
      mrkdwn: true,
    })
  }
}

function splitIntoChunks(text: string, maxLength: number): string[] {
  if (text.length <= maxLength) return [text]

  const chunks: string[] = []
  let remaining = text

  while (remaining.length > maxLength) {
    const slice = remaining.slice(0, maxLength)
    const lastNewline = slice.lastIndexOf('\n')
    const cutAt = lastNewline > 0 ? lastNewline : maxLength
    chunks.push(remaining.slice(0, cutAt))
    remaining = remaining.slice(cutAt).trimStart()
  }

  if (remaining) chunks.push(remaining)
  return chunks
}
