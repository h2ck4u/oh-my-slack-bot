# claude-slack-agents

Slack 슬래시 커맨드(`/cc`) 또는 @멘션, DM으로 Claude 에이전트 팀을 호출하는 봇.
Orchestrator가 요청을 분석해 Designer → Frontend → QA 순으로 실행하고 결과를 실제 파일로 저장한다.

## 아키텍처

```
사용자 입력 (/cc | @멘션 | DM)
    ↓
orchestrator.ts — Claude로 실행 계획 수립 (JSON)
    ↓
agents/base.ts — 에이전틱 루프 (tool use)
    ├── read_file / write_file / list_files / run_command
    └── 진행상황 Slack 스레드에 실시간 게시
```

## 파일 구조

```
src/
├── index.ts           # Slack Bolt 앱, 이벤트 핸들러
├── orchestrator.ts    # 에이전트 실행 계획 수립
├── agents/
│   ├── base.ts        # runAgent() 에이전틱 루프, postAgentMessage()
│   ├── designer.ts    # UI/UX 스펙 작성 (도구 미사용)
│   ├── frontend.ts    # React/TS 파일 구현 (도구 사용)
│   └── qa.ts          # 코드 리뷰 + 테스트 작성 (도구 사용)
├── tools.ts           # read_file / write_file / list_files / run_command
├── claude-client.ts   # Anthropic SDK 싱글턴
├── thread-context.ts  # Slack 스레드 히스토리 수집
├── config.ts          # 환경변수 로딩
└── logger.ts          # 구조화 로거
```

## 환경변수

`.env` 파일 (`.env.example` 참고):

| 변수 | 설명 |
|------|------|
| `SLACK_BOT_TOKEN` | Bot Token (`xoxb-`) |
| `SLACK_BOT_APP_TOKEN` | App-Level Token (`xapp-`, Socket Mode용) |
| `SLACK_BOT_SIGNING_SECRET` | Signing Secret |
| `ANTHROPIC_AUTH_TOKEN` | Claude API 키 |
| `ANTHROPIC_BASE_URL` | 사내 API 게이트웨이 URL (선택) |
| `CLAUDE_MODEL` | 사용할 모델 (기본: `claude-sonnet-4-6`) |
| `DEFAULT_WORKSPACE` | 에이전트가 파일을 읽고 쓸 프로젝트 경로 |

## 실행

```bash
pnpm install
cp .env.example .env   # 환경변수 설정
pnpm dev               # 개발 모드
pnpm build && pnpm start  # 프로덕션
```

## 사용법

| 방법 | 예시 |
|------|------|
| 슬래시 커맨드 | `/cc 로그인 페이지 만들어줘` |
| 채널 @멘션 | `@봇 로그인 페이지 만들어줘` |
| DM | `로그인 페이지 만들어줘` |

## 에이전트 동작 방식

### Orchestrator
- 요청 키워드로 실행할 에이전트 결정
- "만들어줘" → designer + frontend + qa
- "리뷰해줘" → qa만
- "코드 짜줘" → frontend + qa

### 에이전틱 루프 (frontend, qa)
- Claude가 `tool_use`를 반환하면 실제로 파일 읽기/쓰기/명령 실행
- 최대 30회 반복 후 종료
- 각 도구 호출을 Slack 스레드에 실시간 게시

### 도구 목록

| 도구 | 설명 |
|------|------|
| `read_file` | 파일 읽기 |
| `write_file` | 파일 쓰기 (디렉토리 자동 생성) |
| `list_files` | 디렉토리 목록 조회 |
| `run_command` | 쉘 명령 실행 (cwd: DEFAULT_WORKSPACE) |

## 코딩 컨벤션

- TypeScript strict 모드
- 불변성 패턴 (직접 수정 금지, 스프레드/map 사용)
- 함수형 컴포넌트 + hooks
- 파일당 200-400줄 (초과 시 분리)
- `console.log` 사용 금지 → `logger` 사용
- 하드코딩 금지 → `config.ts`에서 환경변수로 관리

## Slack App 필수 권한 (OAuth Scopes)

- `app_mentions:read` — @멘션 수신
- `chat:write` — 메시지 전송
- `channels:history` — 채널 스레드 읽기
- `im:history` — DM 메시지 읽기
- `im:read` — DM 채널 정보
- `im:write` — DM 메시지 전송
- `commands` — 슬래시 커맨드
