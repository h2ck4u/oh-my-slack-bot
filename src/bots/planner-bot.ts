import 'dotenv/config'
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

import { createAgentBot } from '../bot-factory.js'
import { plannerAgent } from '../agents/planner.js'

function required(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`환경 변수 누락: ${key}`)
  return value
}

const app = createAgentBot(plannerAgent, {
  botToken: required('PLANNER_BOT_TOKEN'),
  appToken: required('PLANNER_APP_TOKEN'),
  signingSecret: required('PLANNER_BOT_SIGNING_SECRET'),
})

void app.start().then(() => {
  console.log('📋 Planner Bot 실행 중')
})
