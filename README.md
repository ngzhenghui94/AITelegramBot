# Telegram OMP Agent

A private Telegram interface to the [OMP](https://github.com/can1357/oh-my-pi) agent harness. Text, captions, and transcribed voice messages go to persistent OMP sessions, which can read and edit files, execute code, search the web, and delegate work using OMP's tools.

OMP runs chat requests through the Anthropic Claude API. The bot runs as a long-lived local polling process.

## Requirements

- Node.js 18 or newer for the bot.
- A running Linux Docker engine and permission to build/run containers.
- The compiled Linux `omp` executable on `PATH`, matching the Docker host architecture. Set `OMP_BIN` if it is installed elsewhere.
- A Telegram bot token and the positive numeric Telegram user ID of its owner.
- An Anthropic API key with access to the selected Claude model. An OpenAI API key is optional and used only for voice transcription.
- Optional Upstash Redis credentials for rate limits that survive bot restarts.

The bot requires Docker. There is no fallback that runs agent tools on the host.

## Setup

Install the bot dependencies:

```bash
npm ci
```

Configure `.env` (ignored by Git):

```env
TELEGRAM_BOT_API_KEY=your_telegram_bot_token
ADMINID=your_positive_numeric_telegram_user_id
ANTHROPIC_API_KEY=your_anthropic_api_key
```

`ADMINID` is now required. Both the sender ID and private chat ID must match it. Group chats and other users cannot invoke the agent, use commands, answer questions, or approve actions.

Build the isolated worker and start the bot:

```bash
npm run setup-agent

# Only needed when migrating a bot that still has a webhook; preserves pending updates.
npm run delete-webhook

npm start
```

The image build uses only the installed OMP binary and `Dockerfile.agent`. It does not send the repository, `.env`, or your personal OMP configuration to Docker. It includes Git, Node.js/npm, Python, and Chromium for agent work.

Wait for `Polling started`, then open the bot's private chat and send `/start`. Example tasks:

- "List the files in your workspace."
- "Write a Python script that validates a CSV file, then run it on a small sample."
- "Read this documentation URL and explain the important changes."

Only one polling process may use a bot token. Keep the machine and Docker engine running. Use a process supervisor if you need automatic restart after a polling/network failure or reboot; `npm start` itself does not install one.

## Managed Linux deployment

Use `deploy/telegram-omp.service` for polling instead of PM2. Install the application and its production dependencies in `/srv/apps/telegram-omp`, owned by root and not writable by either service. Create separate non-login system users `telegram-bot` and `telegram-worker` with matching private groups. Install the three units in `/etc/systemd/system`, reload systemd and enable `telegram-omp-worker.socket` and `telegram-omp.service`. Stop the old poller before copying `.agent-state/` into `/var/lib/telegram-bot/` (owner `telegram-bot`, mode 0700) and starting the service. Preserve both existing Docker volumes.

Keep root-only systemd environment files under `/etc/telegram-omp/`. Put `ADMINID` in both. `bot.env` holds the Telegram token, optional OpenAI and Redis credentials, model selection, timeouts and rate limits. `worker.env` holds the Anthropic and search credentials, image and cost settings. Never give the poller Docker access. The socket-activated worker service alone has Docker privileges; it accepts one session at a time for the configured owner. Treat its code and configuration as privileged. Stop the poller before restarting the worker or updating its image. If cleanup fails, inspect the remaining labelled container before restarting the worker service.

## Commands

| Command | Behavior |
|---|---|
| `/start` | Show how to use the private agent. |
| `/reset`, `/clear` | Start a fresh OMP conversation. Workspace files and archived session files are not deleted. |
| `/compact` | Ask OMP to compact older history. Very short sessions have nothing to compact. Counts against the prompt rate limit. |
| `/model` | Show the current model and a bounded selection from OMP's available models. |
| `/model anthropic/model-id` | Select another available Claude model, for example `/model anthropic/claude-haiku-4-5`. |
| `/cancel` | Cancel the active task and stop its container, including background tools. The next request resumes the saved session in a new worker. |

One task runs at a time. Ordinary prompts received while a task is busy are rejected with a busy notice, not silently queued. Approval answers and cancellation remain available while the task runs. Unknown slash commands are not forwarded to OMP's administrative command interface.

## Tool approvals and questions

OMP runs in `always-ask` mode. Reads are normally allowed; writes and execution require explicit approval in Telegram.

- The bot sends the tool's full approval details and buttons for a single-call decision. It does not offer blanket or remembered approval grants.
- Only the authorized user can answer. Buttons are bound to the exact chat, message, and outstanding request, and can be used only once.
- A question needing free text must be answered using Telegram's **Reply** action on that question. An unrelated message is never treated as an approval.
- Unanswered requests expire and are cancelled; they are never automatically approved.
- `/cancel`, completion, or worker failure invalidates outstanding requests. Unsupported or secret-input dialogs fail closed.
- Private model reasoning and raw tool output are not forwarded as chat messages. Assistant text is delivered after each completed assistant message.

Approval authorizes that specific operation. Read its details: code execution can access the worker's files, network, and provider credentials. Web pages and tool results are untrusted input, not permission to take further actions.

## Isolation and persistent state

Each authorized conversation has an OMP container with:

- UID/GID `10001`, a read-only image, dropped Linux capabilities, and no-new-privileges.
- Limits of 2 CPUs, 2 GiB RAM, and 256 processes; a temporary `/tmp` filesystem.
- Separate Docker volumes for `/home/agent` and `/workspace`.
- No host repository/home mounts, Docker socket, or host-network mode.
- No Telegram token, Redis credentials, admin-log token, or personal OMP profile.

Only `ANTHROPIC_API_KEY` and configured search-provider keys are passed into the worker. The optional OpenAI transcription key stays on the bot host. Internet access is available. Container isolation and approval prompts reduce risk; they do not make arbitrary code harmless or impose a network allowlist.

Host metadata in `.agent-state/` records the exact OMP session file for each chat. New and reset sessions are saved before they are reported ready, even before the first message. Worker home and workspace volumes are named `telegram-omp-home-<chat-id>` and `telegram-omp-workspace-<chat-id>`. Keep the metadata and volumes together when backing up or moving the bot. They contain private conversation/workspace data and are not encrypted by this application.

The worker does not inherit this project's or your personal OMP instructions, extensions, skills, or credentials. Its workspace starts separately from the bot repository. Optional external integrations need their own setup inside that environment.

On Ctrl+C or SIGTERM, the bot stops polling, cancels active work, and removes live worker containers. Persistent volumes remain. Updates are acknowledged after admission, so interrupted tasks are not automatically replayed; check the saved state before repeating an operation with side effects.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ANTHROPIC_MODEL` | `claude-sonnet-4-6` | Claude model for new sessions and sessions migrating from another provider. Accepts a bare ID or `anthropic/<id>`. |
| `OPENAI_API_KEY` | unset | Enables voice notes: the bot sends audio to OpenAI for transcription, then sends the text to Claude. Not needed for text chat. |
| `OMP_BIN` | `omp` on `PATH` | Compiled Linux executable used by `npm run setup-agent`. |
| `OMP_DOCKER_IMAGE` | `telegram-omp-agent:local` | Image built and launched for workers. |
| `OMP_STATE_DIR` | `.agent-state` | Host-side persistent session pointers. |
| `OMP_TASK_TIMEOUT_MS` | `600000` | Per-operation deadline; expiry stops the worker. |
| `OMP_APPROVAL_TIMEOUT_MS` | `120000` | Maximum time to answer an approval/question. |
| `OMP_MAX_COST_USD` | `5` | OMP's cumulative session spending guard. Already-running requests can exceed it. |
| `RATE_LIMIT_PER_CHAT_PER_HOUR` | `20` | Accepted prompts per private chat per UTC hour. |
| `RATE_LIMIT_GLOBAL_PER_DAY` | `200` | Accepted prompts per bot per UTC day. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | unset | Optional persistent rate-limit counters. Without them, counters reset when the bot restarts. |

Optional search keys passed through to OMP: `EXA_API_KEY`, `BRAVE_API_KEY`, `TAVILY_API_KEY`, and `FIRECRAWL_API_KEY`. Availability of individual search backends depends on OMP's provider support and credentials.

Prompt limits count requests, not agent steps, tokens, or dollars. Voice is rate-limited before download/transcription. OMP's spending guard does not cover voice transcription or arbitrary separately billed services called by approved tools. Use provider-side spending limits as well.

Restart the bot after changing environment variables. After upgrading the installed OMP binary, rebuild with `npm run setup-agent` and restart. Protect Docker access: controlling the Docker daemon is a host-level privilege, even though individual workers are restricted.

## Switching an existing bot to Claude

Set `ANTHROPIC_API_KEY` in `.env` and restart the existing polling process. The old `AI_MODEL` setting is no longer used. On first startup after migration, the bot uses `ANTHROPIC_MODEL` and keeps the existing conversation and workspace; you do not need `/reset`. Use `/model` to check or change the selection. The bot saves that choice for future restarts.

## Migration from the chatbot

- OMP sessions replace the old 30-minute Redis conversation cache and Redis model preferences. Old chat history is not imported; the first OMP run starts a new session.
- Redis is now used only for optional rate limiting.
- `LOGAPIKEY` is no longer used. Private conversations and approval details are not mirrored to a separate logging bot.
- Generated follow-up buttons have been replaced by genuine OMP approval/question controls.
- Vercel deployment scripts, the webhook handler, and the direct OpenAI chat-completion path are removed. Long-running agent work and interactive approvals require the local worker.

## Troubleshooting

- **No response:** check for a fresh `Polling started` line after restarting. A supervisor can report the bot as online while the worker is crash-looping. If an older build cannot restore an OpenAI model after switching to Claude, update the bot and restart it; do not delete the session or its volumes.
- **Webhook conflict:** run `npm run webhook-info`; its URL must be empty. Stop the old deployment before `npm run delete-webhook`.
- **Missing image:** run `npm run setup-agent`. A package-manager shim is not a compiled OMP executable; point `OMP_BIN` at the actual Linux binary.
- **Model error:** check API credits and access, and choose a model present in `/model`. There is no silent provider fallback.
- **Expired buttons:** repeat the task or wait for the next question; old buttons cannot grant permission.
- **Stuck task:** send `/cancel`. A failed container stop blocks replacement work. If that happens, confirm the named worker has been removed with `docker ps -a`, then restart the bot.
- **Voice failure:** check transcription access and keep audio below 20 MB.

Run the behavioral test suite with `npm test`. Tests use isolated protocol/Telegram doubles; live provider/container checks are separate operational smoke checks.

## License

ISC
