import 'dotenv/config'

function required(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`환경 변수 누락: ${key}`)
  return value
}

export const config = {
  slack: {
    botToken: required('ORCHESTRATOR_BOT_TOKEN'),
    appToken: required('ORCHESTRATOR_APP_TOKEN'),
    signingSecret: required('ORCHESTRATOR_BOT_SIGNING_SECRET'),
  },
  anthropic: {
    apiKey: required('ANTHROPIC_AUTH_TOKEN'),
    baseUrl: process.env.ANTHROPIC_BASE_URL,
    model: process.env.CLAUDE_MODEL ?? 'claude-sonnet-4-6',
  },
  workspace: process.env.DEFAULT_WORKSPACE ?? process.cwd(),
  // 오케스트레이터가 전문 봇 user_id 조회에 사용
  specialistTokens: {
    planner: process.env.PLANNER_BOT_TOKEN ?? '',
    designer: process.env.DESIGNER_BOT_TOKEN ?? '',
    frontend: process.env.FRONTEND_BOT_TOKEN ?? '',
    qa: process.env.QA_BOT_TOKEN ?? '',
  },
}
