import type { WebClient } from '@slack/web-api'

export async function getThreadContext(
  client: WebClient,
  channelId: string,
  threadTs: string,
): Promise<string> {
  const result = await client.conversations.replies({
    channel: channelId,
    ts: threadTs,
    limit: 50,
  })

  return (result.messages ?? [])
    .map((m) => {
      const msg = m as { username?: string; bot_profile?: { name?: string }; user?: string; text?: string }
      const name = msg.username ?? msg.bot_profile?.name ?? msg.user ?? 'unknown'
      return `[${name}]: ${msg.text ?? ''}`
    })
    .join('\n')
}
