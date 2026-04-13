#!/usr/bin/env node
// 사내망 self-signed certificate 허용
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

/**
 * Slack Agent 봇 자동 생성 스크립트
 * 사용법: node scripts/create-bots.mjs <config-token>
 *
 * Config Token 발급:
 *   api.slack.com/apps → 우측 상단 프로필 → Your Apps
 *   → App Configuration Tokens → Generate Token → 워크스페이스 선택
 */

const CONFIG_TOKEN = process.argv[2]

if (!CONFIG_TOKEN) {
  console.error('❌ Config Token이 필요합니다.')
  console.error('   사용법: node scripts/create-bots.mjs <config-token>')
  console.error('')
  console.error('   Config Token 발급: api.slack.com/apps → 프로필 → App Configuration Tokens')
  process.exit(1)
}

// 생성할 봇 목록 (Orchestrator는 기존 봇 사용)
const BOTS = [
  {
    id: 'planner',
    name: 'CC Planner',
    displayName: 'Planner',
    description: '요구사항을 분석하고 기획서를 작성합니다',
  },
  {
    id: 'designer',
    name: 'CC Designer',
    displayName: 'Designer',
    description: 'UI/UX 디자인 스펙을 작성합니다',
  },
  {
    id: 'frontend',
    name: 'CC Frontend',
    displayName: 'Frontend',
    description: 'React/TypeScript 컴포넌트를 구현합니다',
  },
  {
    id: 'qa',
    name: 'CC QA',
    displayName: 'QA',
    description: '코드 리뷰와 테스트를 작성합니다',
  },
]

const COMMON_SCOPES = [
  'chat:write',
  'chat:write.customize',
  'app_mentions:read',
  'im:write',
  'im:history',
  'im:read',
  'channels:history',
  'groups:history',
]

function buildManifest(bot) {
  return {
    display_information: {
      name: bot.name,
      description: bot.description,
    },
    features: {
      bot_user: {
        display_name: bot.displayName,
        always_online: true,
      },
    },
    oauth_config: {
      scopes: {
        bot: COMMON_SCOPES,
      },
    },
    settings: {
      event_subscriptions: {
        bot_events: ['app_mention', 'message.im'],
      },
      interactivity: { is_enabled: false },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  }
}

async function createApp(bot) {
  const res = await fetch('https://slack.com/api/apps.manifest.create', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${CONFIG_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ manifest: buildManifest(bot) }),
  })

  const data = await res.json()

  if (!data.ok) {
    throw new Error(data.error ?? 'unknown error')
  }

  return data
}

async function main() {
  console.log('🤖 Claude Agent 봇 생성 중...')
  console.log('   (Orchestrator는 기존 봇 사용)\n')

  const results = []

  for (const bot of BOTS) {
    process.stdout.write(`  ${bot.name} 생성 중... `)
    try {
      const result = await createApp(bot)
      console.log(`✅  app_id: ${result.app_id}`)
      results.push({ bot, result })
    } catch (err) {
      console.log(`❌  ${err.message}`)
      if (err.cause) console.log(`      원인: ${err.cause}`)
    }
  }

  if (results.length === 0) {
    console.error('\n❌ 생성된 봇이 없습니다. Config Token을 확인하세요.')
    process.exit(1)
  }

  // ── 설치 안내 ──────────────────────────────────────────
  console.log('\n' + '─'.repeat(60))
  console.log('📋 Step 1: 각 봇을 워크스페이스에 설치하세요\n')

  for (const { bot, result } of results) {
    console.log(`  [${bot.displayName}]`)
    console.log(`  설치 URL: ${result.oauth_authorize_url}`)
    console.log()
  }

  // ── .env 템플릿 출력 ────────────────────────────────────
  console.log('─'.repeat(60))
  console.log('📋 Step 2: 설치 완료 후 .env에 추가할 내용\n')
  console.log('  # ── 기존 Orchestrator (기존 봇) ──')
  console.log('  SLACK_BOT_TOKEN=xoxb-...')
  console.log('  SLACK_BOT_APP_TOKEN=xapp-...')
  console.log('  SLACK_BOT_SIGNING_SECRET=...')
  console.log()

  for (const { bot, result } of results) {
    const key = bot.id.toUpperCase()
    console.log(`  # ── ${bot.name} ──`)
    console.log(`  ${key}_BOT_SIGNING_SECRET=${result.credentials?.signing_secret}`)
    console.log(`  ${key}_BOT_TOKEN=xoxb-...          # 설치 후 발급`)
    console.log(`  ${key}_APP_TOKEN=xapp-...           # 아래 Step 3에서 발급`)
    console.log()
  }

  // ── App-Level Token 안내 ────────────────────────────────
  console.log('─'.repeat(60))
  console.log('📋 Step 3: 각 봇의 App-Level Token 발급 (Socket Mode용)\n')
  console.log('  api.slack.com/apps → 봇 선택')
  console.log('  → Basic Information → App-Level Tokens')
  console.log('  → Generate Token and Scopes')
  console.log('  → Name: socket-token  |  Scope: connections:write')
  console.log('  → 발급된 xapp-... 를 XXX_APP_TOKEN에 입력\n')

  console.log('─'.repeat(60))
  console.log('✅ 완료! .env 설정 후 봇을 실행하세요.\n')
}

main().catch((err) => {
  console.error('❌ 오류:', err.message)
  process.exit(1)
})
