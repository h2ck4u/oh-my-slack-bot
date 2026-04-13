import type { WebClient } from '@slack/web-api'
import { WebClient as SlackWebClient } from '@slack/web-api'
import { anthropic } from './claude-client.js'
import { config } from './config.js'
import { designerAgent } from './agents/designer.js'
import { frontendAgent } from './agents/frontend.js'
import { qaAgent } from './agents/qa.js'
import { plannerAgent } from './agents/planner.js'
import { logger } from './logger.js'

// 채널별 취소 플래그
const cancelFlags = new Map<string, boolean>()

export function requestCancel(channelId: string): void {
  cancelFlags.set(channelId, true)
}

export function isCancelled(channelId: string): boolean {
  return cancelFlags.get(channelId) === true
}

function clearCancel(channelId: string): void {
  cancelFlags.delete(channelId)
}

// 전문 봇 user ID 캐시 (auth.test 결과)
let cachedBotUserIds: Record<string, string> | null = null

async function getSpecialistBotUserIds(): Promise<Record<string, string>> {
  if (cachedBotUserIds) return cachedBotUserIds

  const tokens = config.specialistTokens
  const entries = Object.entries(tokens).filter(([, token]) => token)

  const results = await Promise.all(
    entries.map(async ([name, token]) => {
      const client = new SlackWebClient(token)
      const auth = await client.auth.test()
      return [name, auth.user_id as string] as [string, string]
    }),
  )

  cachedBotUserIds = Object.fromEntries(results)
  logger.info('Orchestrator', 'specialist bot user IDs cached', cachedBotUserIds)
  return cachedBotUserIds
}

const ORCHESTRATOR_SYSTEM = `당신은 개발 팀 오케스트레이터입니다.
사용자의 요청을 분석하고 어떤 에이전트가 필요한지, 어떤 순서로 실행해야 하는지 결정하세요.

응답은 반드시 JSON 형식으로만 작성하세요 (마크다운 코드블록 없이):
{
  "summary": "요청 요약 (1-2문장)",
  "agents": [
    { "type": "planner", "task": "에이전트에게 줄 구체적인 작업 지시" },
    { "type": "designer", "task": "에이전트에게 줄 구체적인 작업 지시" },
    { "type": "frontend", "task": "에이전트에게 줄 구체적인 작업 지시" },
    { "type": "qa", "task": "에이전트에게 줄 구체적인 작업 지시" }
  ]
}

에이전트 타입:
- planner: 요구사항 분석 및 기획서 작성 (새 기능/페이지 개발 시 먼저 실행)
- designer: UI/UX 디자인 스펙 작성 (컴포넌트 구현 전 실행)
- frontend: React/TypeScript 컴포넌트 구현
- qa: 테스트 작성, 코드 리뷰

판단 기준:
- "만들어줘", "개발해줘", "구현해줘" (새 기능) → planner + designer + frontend + qa
- "만들어줘", "구현해줘" (작은 컴포넌트) → designer + frontend + qa
- "리뷰해줘", "검토해줘" → qa만
- "코드 짜줘", 코드 스니펫 포함 → frontend + qa
- 단순 질문 → frontend만

불필요한 에이전트는 제외하세요.`

interface AgentAssignment {
  type: 'planner' | 'designer' | 'frontend' | 'qa'
  task: string
}

interface OrchestratorPlan {
  summary: string
  agents: AgentAssignment[]
}

const agentDisplayMap = {
  planner: plannerAgent,
  designer: designerAgent,
  frontend: frontendAgent,
  qa: qaAgent,
}

export async function orchestrate(
  userRequest: string,
  channelId: string,
  threadTs: string,
  client: WebClient,
): Promise<void> {
  clearCancel(channelId)
  logger.info('Orchestrator', 'analyzing request', { request: userRequest, channel: channelId })

  // 1. 전문 봇 user ID 확보
  const botUserIds = await getSpecialistBotUserIds()

  // 2. 오케스트레이터: 태스크 분석
  const planResponse = await anthropic.messages.create({
    model: config.anthropic.model,
    max_tokens: 1024,
    system: ORCHESTRATOR_SYSTEM,
    messages: [{ role: 'user', content: userRequest }],
  })

  const planText =
    planResponse.content[0].type === 'text' ? planResponse.content[0].text : '{}'

  let plan: OrchestratorPlan
  try {
    const cleaned = planText.replace(/```json\n?|\n?```/g, '').trim()
    plan = JSON.parse(cleaned) as OrchestratorPlan
  } catch {
    plan = {
      summary: userRequest,
      agents: [{ type: 'frontend', task: userRequest }],
    }
  }

  logger.info('Orchestrator', 'plan resolved', {
    summary: plan.summary,
    agents: plan.agents.map((a) => a.type),
  })

  // 3. 체인 구성 (봇 user ID 순서열)
  const chain = plan.agents
    .map((a) => botUserIds[a.type])
    .filter((id): id is string => !!id)

  const chainStr = chain.join('→')
  const agentNames = plan.agents
    .map((a) => {
      const ag = agentDisplayMap[a.type]
      return ag ? `${ag.emoji} ${ag.name}` : a.type
    })
    .join(' → ')

  logger.info('Orchestrator', 'chain built', { chain, chainStr, firstBotId: chain[0] })

  // 4. 계획 메시지 + [CHAIN:...] 마커 게시 (전문 봇들이 다음 봇 ID를 이 마커로 파악)
  await client.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text: `:brain: *Orchestrator*\n*분석:* ${plan.summary}\n*실행 순서:* ${agentNames}\n[CHAIN:${chainStr}]`,
    mrkdwn: true,
  })

  if (isCancelled(channelId)) return

  // 5. 첫 번째 봇 @멘션 (이후 봇들은 체인을 따라 자동 호출)
  const firstAgent = plan.agents[0]
  const firstBotId = chain[0]

  if (!firstBotId || !firstAgent) {
    await client.chat.postMessage({
      channel: channelId,
      thread_ts: threadTs,
      text: '⚠️ 실행할 에이전트를 찾을 수 없습니다.',
    })
    return
  }

  const mentionResult = await client.chat.postMessage({
    channel: channelId,
    thread_ts: threadTs,
    text: `<@${firstBotId}> ${firstAgent.task}`,
  })
  logger.info('Orchestrator', 'first bot mentioned', { botId: firstBotId, ts: mentionResult.ts, ok: mentionResult.ok })
}
