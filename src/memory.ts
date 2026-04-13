/**
 * 스레드별 에이전트 상태를 JSON 파일로 영속화.
 * 봇 재시작 후에도 revisionCount, 생성 파일 목록 등을 유지합니다.
 */
import { readFile, writeFile, mkdir } from 'fs/promises'
import { join, resolve } from 'path'
import { logger } from './logger.js'

interface ThreadMemory {
  channelId: string
  threadTs: string
  revisionCounts: Record<string, number> // agentName → 재검토 횟수
  filesCreated: string[]                 // 생성된 파일 경로 목록
  updatedAt: string
}

const MEMORY_DIR = resolve('.agent-memory')

function memoryPath(channelId: string, threadTs: string): string {
  const key = `${channelId}-${threadTs}`.replace(/\./g, '_')
  return join(MEMORY_DIR, `${key}.json`)
}

async function load(channelId: string, threadTs: string): Promise<ThreadMemory> {
  try {
    const raw = await readFile(memoryPath(channelId, threadTs), 'utf-8')
    return JSON.parse(raw) as ThreadMemory
  } catch {
    return { channelId, threadTs, revisionCounts: {}, filesCreated: [], updatedAt: new Date().toISOString() }
  }
}

async function save(memory: ThreadMemory): Promise<void> {
  try {
    await mkdir(MEMORY_DIR, { recursive: true })
    await writeFile(memoryPath(memory.channelId, memory.threadTs), JSON.stringify(memory, null, 2), 'utf-8')
  } catch (err) {
    logger.error('Memory', 'save failed', { error: err instanceof Error ? err.message : err })
  }
}

export async function getRevisionCount(channelId: string, threadTs: string, agentName: string): Promise<number> {
  const mem = await load(channelId, threadTs)
  return mem.revisionCounts[agentName] ?? 0
}

export async function incrementRevisionCount(channelId: string, threadTs: string, agentName: string): Promise<number> {
  const mem = await load(channelId, threadTs)
  const next = (mem.revisionCounts[agentName] ?? 0) + 1
  mem.revisionCounts[agentName] = next
  mem.updatedAt = new Date().toISOString()
  await save(mem)
  logger.info('Memory', `revision count updated`, { agentName, count: next })
  return next
}

export async function clearRevisionCounts(channelId: string, threadTs: string): Promise<void> {
  const mem = await load(channelId, threadTs)
  mem.revisionCounts = {}
  mem.updatedAt = new Date().toISOString()
  await save(mem)
}

export async function addCreatedFiles(channelId: string, threadTs: string, files: string[]): Promise<void> {
  const mem = await load(channelId, threadTs)
  const existing = new Set(mem.filesCreated)
  for (const f of files) existing.add(f)
  mem.filesCreated = [...existing]
  mem.updatedAt = new Date().toISOString()
  await save(mem)
}

export async function getCreatedFiles(channelId: string, threadTs: string): Promise<string[]> {
  const mem = await load(channelId, threadTs)
  return mem.filesCreated
}
