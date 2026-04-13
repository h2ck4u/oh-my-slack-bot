import 'dotenv/config'
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

import { createAgentBot } from '../bot-factory.js'
import { frontendAgent } from '../agents/frontend.js'

function required(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`환경 변수 누락: ${key}`)
  return value
}

const app = createAgentBot(frontendAgent, {
  botToken: required('FRONTEND_BOT_TOKEN'),
  appToken: required('FRONTEND_APP_TOKEN'),
  signingSecret: required('FRONTEND_BOT_SIGNING_SECRET'),
})

void app.start().then(() => {
  console.log('💻 Frontend Bot 실행 중')
})
