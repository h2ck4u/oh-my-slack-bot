import 'dotenv/config'
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'

import { createAgentBot } from '../bot-factory.js'
import { designerAgent } from '../agents/designer.js'

function required(key: string): string {
  const value = process.env[key]
  if (!value) throw new Error(`환경 변수 누락: ${key}`)
  return value
}

const app = createAgentBot(designerAgent, {
  botToken: required('DESIGNER_BOT_TOKEN'),
  appToken: required('DESIGNER_APP_TOKEN'),
  signingSecret: required('DESIGNER_BOT_SIGNING_SECRET'),
})

void app.start().then(() => {
  console.log('🎨 Designer Bot 실행 중')
})
