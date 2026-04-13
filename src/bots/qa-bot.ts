import 'dotenv/config'
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

import { createAgentBot } from '../bot-factory.js'
import { qaAgent } from '../agents/qa.js'

function required(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`환경 변수 누락: ${key}`)
  return value
}

const app = createAgentBot(qaAgent, {
  botToken: required('QA_BOT_TOKEN'),
  appToken: required('QA_APP_TOKEN'),
  signingSecret: required('QA_BOT_SIGNING_SECRET'),
})

void app.start().then(() => {
  console.log('✅ QA Bot 실행 중')
})
