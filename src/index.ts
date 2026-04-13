import 'dotenv/config'

// 사내망 self-signed certificate 허용
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

import { App, LogLevel } from '@slack/bolt'
import { config } from './config.js'
import { orchestrate, requestCancel } from './orchestrator.js'
import { logger } from './logger.js'

const app = new App({
  token: config.slack.botToken,
  signingSecret: config.slack.signingSecret,
  socketMode: true,
  appToken: config.slack.appToken,
  logLevel: LogLevel.INFO,
})

// DM 메시지 처리 (봇 자신의 메시지 제외)
app.message(async ({ message, client }) => {
  const msg = message as {
    channel_type?: string
    bot_id?: string
    text?: string
    channel?: string
    ts?: string
    thread_ts?: string
    subtype?: string
  }

  logger.info('MESSAGE', `received`, { channel_type: msg.channel_type, bot_id: msg.bot_id, text: msg.text })

  // DM이 아니거나 봇 메시지면 무시
  if (msg.channel_type !== 'im' || msg.bot_id || msg.subtype) return

  const text = (msg.text ?? '').replace(/^\/cc\s*/i, '').trim()
  if (!text) return

  if (text.toLowerCase() === 'stop') {
    requestCancel(msg.channel!)
    await client.chat.postMessage({ channel: msg.channel!, text: ':stop_sign: 중단 요청됨' })
    return
  }

  logger.info('DM', `processing request`, { text })

  const root = await client.chat.postMessage({
    channel: msg.channel!,
    text: `:rocket: *Agent Team 작업 시작*\n> ${text}`,
    mrkdwn: true,
  })

  if (!root.ts) return

  await orchestrate(text, msg.channel!, root.ts, client)
})

// 채널 @멘션 처리
app.event('app_mention', async ({ event, client }) => {
  logger.info('MENTION', `received`, { channel: event.channel, text: event.text })

  // "<@BOTID> 로그인 페이지 만들어줘" → "로그인 페이지 만들어줘"
  const text = event.text
    .replace(/<@[A-Z0-9]+>/g, '')
    .replace(/^\/cc\s*/i, '')
    .trim()

  if (!text) {
    await client.chat.postMessage({
      channel: event.channel,
      thread_ts: event.thread_ts ?? event.ts,
      text: '사용법: `@봇 <작업 요청>`\n예) `@봇 로그인 페이지 만들어줘`',
    })
    return
  }

  if (text.toLowerCase() === 'stop') {
    requestCancel(event.channel)
    await client.chat.postMessage({
      channel: event.channel,
      thread_ts: event.thread_ts ?? event.ts,
      text: ':stop_sign: 중단 요청됨',
    })
    return
  }

  logger.info('MENTION', `processing request`, { text })

  // 멘션이 속한 스레드에 계속 게시 (스레드 없으면 멘션 메시지를 루트로)
  const rootTs = event.thread_ts ?? event.ts

  await client.chat.postMessage({
    channel: event.channel,
    thread_ts: rootTs,
    text: `:rocket: *Agent Team 작업 시작*\n> ${text}`,
    mrkdwn: true,
  })

  await orchestrate(text, event.channel, rootTs, client)
})

// 모든 슬래시 커맨드 로깅 (디버깅용)
app.command(/.*/, async ({ command, next }) => {
  logger.info('COMMAND', `received`, { command: command.command, text: command.text, user: command.user_id })
  await next()
})

// /cc 슬래시 커맨드: 에이전트 팀 호출
app.command('/cc', async ({ command, ack, client }) => {
  await ack()

  const text = command.text.trim()
  logger.info('/cc', `received`, { user: command.user_id, channel: command.channel_id, text })

  if (text.toLowerCase() === 'stop') {
    requestCancel(command.channel_id)
    await client.chat.postMessage({ channel: command.channel_id, text: ':stop_sign: 중단 요청됨' })
    return
  }

  if (!text) {
    await client.chat.postMessage({
      channel: command.channel_id,
      text: [
        '사용법: `/cc <작업 요청>`',
        '',
        '*예시:*',
        '• `/cc 로그인 페이지 만들어줘`',
        '• `/cc 이 코드 리뷰해줘`',
        '• `/cc UserCard 컴포넌트 구현해줘`',
      ].join('\n'),
      mrkdwn: true,
    })
    return
  }

  // 스레드 루트 메시지 생성 (이후 모든 에이전트가 이 스레드에 답변)
  const root = await client.chat.postMessage({
    channel: command.channel_id,
    text: `:rocket: *Agent Team 작업 시작*\n> ${text}`,
    mrkdwn: true,
  })

  if (!root.ts) {
    await client.chat.postMessage({
      channel: command.channel_id,
      text: '오류: 스레드를 시작할 수 없습니다.',
    })
    return
  }

  await orchestrate(text, command.channel_id, root.ts, client)
})

void (async () => {
  await app.start()
  console.log('⚡️ Claude Slack Agents 실행 중')
  console.log('  /cc <요청> — 에이전트 팀 호출')
  console.log('    예) /cc 로그인 페이지 만들어줘')
  console.log('    예) /cc 이 코드 리뷰해줘')
})()
