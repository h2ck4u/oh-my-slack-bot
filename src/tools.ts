import { readFile, writeFile, readdir, mkdir } from 'fs/promises'
import { join, resolve, dirname } from 'path'
import { exec } from 'child_process'
import { promisify } from 'util'
import { config } from './config.js'
import { logger } from './logger.js'

const execAsync = promisify(exec)

// 실행 차단 패턴 — 파일 삭제, 권한 변경, 강제 git 조작 등 위험 명령 금지
const BLOCKED_COMMANDS = [
  /\brm\b/,           // rm, rm -rf
  /\brmdir\b/,        // rmdir
  /\bdd\b/,           // dd (디스크 덮어쓰기)
  /\bmkfs\b/,         // 파티션 포맷
  /\bsudo\b/,         // 권한 상승
  /\bchmod\b/,        // 권한 변경
  /\bchown\b/,        // 소유자 변경
  /\bgit\s+reset\s+--hard\b/, // git 강제 리셋
  /\bgit\s+clean\b/,  // git 파일 삭제
  /\bgit\s+push\b/,   // 원격 push
  /\bgit\s+force\b/,  // force 관련
  />\s*\/dev\//,      // /dev/null 등 리다이렉트
  /\bkill\b/,         // 프로세스 종료
  /\bpkill\b/,
  /\bshutdown\b/,
  /\breboot\b/,
]

function assertSafeCommand(command: string): void {
  for (const pattern of BLOCKED_COMMANDS) {
    if (pattern.test(command)) {
      throw new Error(`차단된 명령어 패턴 (${pattern}): "${command}"`)
    }
  }
}

function safePath(relativePath: string): string {
  const workspace = resolve(config.workspace)
  const absolute = resolve(join(workspace, relativePath))
  if (!absolute.startsWith(workspace + '/') && absolute !== workspace) {
    throw new Error(`워크스페이스 외부 경로 접근 차단: ${relativePath}`)
  }
  return absolute
}

export interface ToolDefinition {
  name: string
  description: string
  input_schema: {
    type: 'object'
    properties: Record<string, { type: string; description: string }>
    required: string[]
  }
}

export const TOOLS: ToolDefinition[] = [
  {
    name: 'read_file',
    description: '워크스페이스의 파일 내용을 읽습니다.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '워크스페이스 기준 상대 경로 (예: src/components/Login.tsx)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: '워크스페이스에 파일을 생성하거나 덮어씁니다. 경로의 디렉토리가 없으면 자동 생성합니다.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '워크스페이스 기준 상대 경로' },
        content: { type: 'string', description: '파일에 쓸 전체 내용' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'list_files',
    description: '디렉토리의 파일 및 폴더 목록을 조회합니다.',
    input_schema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '워크스페이스 기준 상대 경로 (예: src/components)' },
      },
      required: ['path'],
    },
  },
  {
    name: 'run_command',
    description: '워크스페이스에서 쉘 명령어를 실행합니다. 타입 체크, 테스트, 빌드에 활용하세요.',
    input_schema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: '실행할 쉘 명령어 (예: npx tsc --noEmit)' },
      },
      required: ['command'],
    },
  },
]

export async function executeTool(name: string, input: Record<string, string>): Promise<string> {
  logger.info('Tool', `executing ${name}`, { path: input.path ?? input.command })
  try {
    switch (name) {
      case 'read_file': {
        const content = await readFile(safePath(input.path), 'utf-8')
        return content
      }
      case 'write_file': {
        const filePath = safePath(input.path)
        await mkdir(dirname(filePath), { recursive: true })
        await writeFile(filePath, input.content, 'utf-8')
        logger.info('Tool', `write_file done`, { path: input.path, chars: input.content.length })
        return `저장 완료: ${input.path} (${input.content.length} chars)`
      }
      case 'list_files': {
        const entries = await readdir(safePath(input.path), { withFileTypes: true })
        const lines = entries.map((e) => `${e.isDirectory() ? '[dir]' : '[file]'} ${e.name}`)
        return lines.join('\n') || '(빈 디렉토리)'
      }
      case 'run_command': {
        assertSafeCommand(input.command)
        const { stdout, stderr } = await execAsync(input.command, {
          cwd: config.workspace,
          timeout: 300_000, // 5분
        })
        return [stdout.trim(), stderr.trim()].filter(Boolean).join('\n') || '(출력 없음)'
      }
      default:
        return `알 수 없는 도구: ${name}`
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logger.error('Tool', `${name} failed`, { error: message })
    return `오류: ${message}`
  }
}

export function toolEmoji(name: string): string {
  const map: Record<string, string> = {
    read_file: ':mag:',
    write_file: ':pencil2:',
    list_files: ':file_folder:',
    run_command: ':gear:',
  }
  return map[name] ?? ':wrench:'
}
