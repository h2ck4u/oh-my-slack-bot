import { App, LogLevel } from '@slack/bolt'
import type { AgentConfig } from './agents/base.js'
import { runAgent, postAgentMessage } from './agents/base.js'
import { logger } from './logger.js'
import {
  getRevisionCount,
  incrementRevisionCount,
  clearRevisionCounts,
} from './memory.js'

export interface BotCredentials {
  botToken: string
  appToken: string
  signingSecret: string
}

// [CHAIN:UA→UB→UC] 형식 파싱
function parseChain(text: string): string[] {
  const match = text.match(/\[CHAIN:([A-Z0-9→]+)\]/)
  if (!match) return []
  return match[1].split('→').filter(Boolean)
}

function findNextInChain(chain: string[], myUserId: string): string | null {
  const idx = chain.indexOf(myUserId)
  if (idx === -1 || idx === chain.length - 1) return null
  return chain[idx + 1]
}

function findPrevInChain(chain: string[], myUserId: string): string | null {
  const idx = chain.indexOf(myUserId)
  if (idx <= 0) return null
  return chain[idx - 1]
}

// [REVISION_REQUEST:U_xxx] 파싱
function parseRevisionRequester(text: string): string | null {
  const match = text.match(/\[REVISION_REQUEST:([A-Z0-9]+)\]/)
  return match ? match[1] : null
}

export function createAgentBot(agentConfig: AgentConfig, credentials: BotCredentials): App {
  const app = new App({
    token: credentials.botToken,
    appToken: credentials.appToken,
    signingSecret: credentials.signingSecret,
    socketMode: true,
    logLevel: LogLevel.INFO,
  })

  app.event('app_mention', async ({ event, client }) => {
    logger.info(agentConfig.name, 'mention received', { channel: event.channel, text: event.text })

    // 자기 자신이 보낸 메시지 무시 (무한루프 방지)
    const auth = await client.auth.test()
    const myUserId = auth.user_id as string
    if (event.user === myUserId) return

    const rootTs = event.thread_ts ?? event.ts

    // 수정 요청 여부 파악
    const revisionRequesterId = parseRevisionRequester(event.text)

    // 작업 내용 추출
    const task = event.text
      .replace(/<@[A-Z0-9]+>/g, '')
      .replace(/\[REVISION_REQUEST:[A-Z0-9]+\]/g, '')
      .trim()
    if (!task) return

    // 스레드에서 [CHAIN:...] 탐색
    let chain: string[] = []
    try {
      const thread = await client.conversations.replies({ channel: event.channel, ts: rootTs, limit: 50 })
      for (const msg of thread.messages ?? []) {
        const parsed = parseChain(msg.text ?? '')
        if (parsed.length > 0) { chain = parsed; break }
      }
    } catch { /* 단독 호출 시 무시 */ }

    const nextBotId = findNextInChain(chain, myUserId)
    logger.info(agentConfig.name, 'chain resolved', { myUserId, chain, nextBotId, isRevision: !!revisionRequesterId })

    // ── 스트리밍: "작업 중" 메시지 (도구 호출마다 실시간 업데이트) ──
    const label = revisionRequesterId ? '수정 중...' : '작업 중...'
    const thinking = await client.chat.postMessage({
      channel: event.channel,
      thread_ts: rootTs,
      text: `${agentConfig.emoji} *${agentConfig.name}* ${label}`,
      mrkdwn: true,
    })

    const onStatusUpdate = async (msg: string): Promise<void> => {
      if (!thinking.ts) return
      await client.chat.update({
        channel: event.channel,
        ts: thinking.ts,
        text: `${agentConfig.emoji} *${agentConfig.name}* ${label}\n> ${msg}`,
      }).catch(() => {})
    }

    try {
      // ── 에이전트 실행 (스트리밍 콜백 전달) ──
      const result = await runAgent(agentConfig, task, event.channel, rootTs, client, onStatusUpdate)

      if (thinking.ts) {
        await client.chat.delete({ channel: event.channel, ts: thinking.ts }).catch(() => {})
      }

      await postAgentMessage(agentConfig, result, event.channel, rootTs, client)

      // ── 다음 단계 결정 ──────────────────────────────────────────
      if (revisionRequesterId) {
        // 수정 완료 → QA에게 재검토 요청
        await client.chat.postMessage({
          channel: event.channel,
          thread_ts: rootTs,
          text: `<@${revisionRequesterId}> 수정이 완료됐습니다. 재검토 부탁드립니다.`,
        })
      } else if (agentConfig.revisionsEnabled && result.includes('[REVISION_NEEDED]')) {
        // P0 이슈 발견 → 이전 봇에게 수정 요청 (영속 메모리 사용)
        const count = await incrementRevisionCount(event.channel, rootTs, agentConfig.name)
        const max = agentConfig.maxRevisions ?? 3

        if (count <= max) {
          const prevBotId = findPrevInChain(chain, myUserId)
          if (prevBotId) {
            logger.info(agentConfig.name, `P0 found — requesting revision ${count}/${max}`, { prevBotId })
            await client.chat.postMessage({
              channel: event.channel,
              thread_ts: rootTs,
              text: `<@${prevBotId}> :warning: P0 이슈가 발견됐습니다 (${count}/${max}차). 위 리뷰를 참고해서 수정해주세요.\n[REVISION_REQUEST:${myUserId}]`,
            })
          } else {
            await client.chat.postMessage({
              channel: event.channel,
              thread_ts: rootTs,
              text: ':white_check_mark: *작업 완료* (P0 이슈 있으나 수정 대상 에이전트 없음)',
              mrkdwn: true,
            })
          }
        } else {
          logger.warn(agentConfig.name, `max revisions (${max}) reached`)
          await client.chat.postMessage({
            channel: event.channel,
            thread_ts: rootTs,
            text: `:warning: *최대 재검토 횟수(${max}회)에 도달했습니다. 수동 검토가 필요합니다.*`,
            mrkdwn: true,
          })
          await clearRevisionCounts(event.channel, rootTs)
        }
      } else if (nextBotId) {
        // 정상 체인 진행
        await clearRevisionCounts(event.channel, rootTs)
        await client.chat.postMessage({
          channel: event.channel,
          thread_ts: rootTs,
          text: `<@${nextBotId}> 이전 작업 결과를 참고해서 다음 작업을 이어서 진행해줘.`,
        })
      } else {
        // 체인 마지막 — 완료
        await clearRevisionCounts(event.channel, rootTs)
        await client.chat.postMessage({
          channel: event.channel,
          thread_ts: rootTs,
          text: ':white_check_mark: *모든 에이전트 작업 완료*',
          mrkdwn: true,
        })
      }
    } catch (err) {
      if (thinking.ts) {
        await client.chat.delete({ channel: event.channel, ts: thinking.ts }).catch(() => {})
      }
      logger.error(agentConfig.name, 'task failed', { error: err instanceof Error ? err.message : err })
      await client.chat.postMessage({
        channel: event.channel,
        thread_ts: rootTs,
        text: `${agentConfig.emoji} *${agentConfig.name}* 오류: ${err instanceof Error ? err.message : '알 수 없는 오류'}`,
        mrkdwn: true,
      })
    }
  })

  return app
}
