# 🗓️ Agent Calendar — skill orchestrator

An interactive calendar where every day holds a list of **skills** to run across
your **systems**: GitHub, Tableau, Snowflake and Desktop out of the box, plus any you add (Jira,
Power BI, ServiceNow…). Each scheduled skill picks its own
**execution model** — GitHub Copilot CLI, OpenAI Codex CLI, Snowflake Cortex Code
(CoCo), Gemini, OpenAI, Anthropic or Meta APIs, a local Ollama model, a local shell, or any agent you add. A cartoon office shows one agent per system: they type
while running, sweat on failure and celebrate when done. The colour of each agent's
headset shows its execution model.

![Agent Calendar on a desktop monitor: the cartoon office, skill library, month calendar and day plan](docs/screenshot.png)

![Demo: scheduling four skills on a day and running them in dry-run mode while the office agents work](docs/demo.gif)

🎬 **[Watch the narrated video tutorial on YouTube](https://youtu.be/G9nKveKE-IU)** (1:43): a tour of the layout, scheduling, repeats, running a day, systems and settings.

> **A local tool, not a hosted service.** It runs shell commands and agent CLIs on your machine with
> your `.env` credentials, and it has no login. Read [Security](#security) before changing `HOST`.

## Requirements

- **macOS or Linux.** On Windows, use [WSL](https://learn.microsoft.com/windows/wsl/), because commands run through `/bin/sh`.
- **Python 3.9+** and `curl`. Node.js (≥ 22) is installed into the venv for you; you don't need it on the system.
- **Optional, one per execution model you use** (any you leave out fall back to simulation):

| Model | Needs on `PATH` |
|---|---|
| githubcopilot | [GitHub CLI](https://cli.github.com) `gh`, signed in with Copilot access |
| codex | [OpenAI Codex CLI](https://github.com/openai/codex) `codex` (or `OPENAI_API_KEY`) |
| coco | Snowflake Cortex Code CLI `cortex` |
| localai | [Ollama](https://ollama.com) `ollama`, plus a tool-calling model (`ollama pull qwen3:8b`) |
| local | nothing extra |
| gemini-cli | [Gemini CLI](https://github.com/google-gemini/gemini-cli) `gemini` (`npm i -g @google/gemini-cli`), signed in or `GEMINI_API_KEY` |
| gemini-api, openai-api, muse | nothing on `PATH`, just the API key in `.env` (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `META_API_KEY`) |

## Quick start (venv)

The Python venv also hosts the Node.js runtime: `requirements.txt` installs
[`nodeenv`](https://pypi.org/project/nodeenv/), which puts `node` and `npm` into `.venv/bin`.

```bash
git clone <this repo> && cd agent_calendar
./setup.sh          # one-time: .venv + Node (LTS) inside it + npm deps + UI build
./start.command     # macOS: start the app and open http://127.0.0.1:5174 (Ctrl+C stops it)
./start.sh          # Linux / WSL: same launcher
./make_shortcut.sh  # macOS: "Agent Calendar.app" on the Desktop; Linux: an app-menu entry
cp .env.example .env  # then fill in only what you use (see Configuration)
```

- **Double-click** `start.command` in Finder or the **Agent Calendar.app** shortcut. Drag the app into the Dock for one-click launching. It opens Terminal running the server, so close that window or press Ctrl+C to stop.
- On first launch `start.command` runs `setup.sh` automatically if needed. It rebuilds the UI only when files under `web/` change.
- If the app is already running, the launcher just opens the browser.

## Configuration (`.env`)

Copy `.env.example` to `.env`. `.env` is git-ignored.

- **Server settings:** `PORT`, `HOST`, `AGENT_CAL_DB` (the JSON store location) and `AGENT_CAL_SECRET_SCAN` (see [Secret scan](#secret-scan)).
- **Credentials for each system:** GitHub, OpenAI, Snowflake and Tableau. Add more from the app; see [Onboarding a system's `.env` variables](#onboarding-a-systems-env-variables).

Every variable is passed to the agent CLIs and local skill commands the app runs. Blank values are skipped, so existing `gh` / `codex` / `cortex` logins keep working. Real environment variables take precedence over `.env`.

## Development

```bash
source .venv/bin/activate
npm run dev        # API on :5174, UI with hot reload on http://localhost:5173
npm test           # backend tests
```

## Using it

- **Schedule**: drag a skill from the library onto a day, or use *+ Add skill* in the day panel. Drag chips between days to reschedule.
- **Choose the execution model** per task with the dropdown. Each skill has a default.
- **Run**: *▶ Run day* runs the whole plan. ▶ on a row runs one task. Output streams live into the log pane.
- **Dry run** (top-right toggle) is on by default and simulates every run. Switch to **⚡ Live** to execute for real.
- **Copy a day's plan** to another date to reuse it once.

## Systems

Click **🧩** in the skill library header, or *🧩 Add or edit systems…* under the skill groups, to manage systems.
The **＋** next to the *System* picker in the skill form opens the same editor. For each system you can set:

- **name, icon (emoji) and colour**: used for the office desk, the library group and the calendar chips;
- **default model**: what new skills on that system start with;
- **keywords**: used to place SKILL.md files that don't say `system:`. A file goes to the system whose
  name or keywords it mentions most, and falls back to Desktop.

Use ↑/↓ to set the order of the desks and library groups. The office adds a new row of desks after every four systems.

- **From a SKILL.md:** `system: Jira` matches an existing system by id or name, case-insensitively.
  If there's no match, the system is added automatically with a 🧩 icon, ready for you to customise.
- **Removing** a system is blocked while skills still use it; the error lists them. SKILL.md files that
  name it explicitly count. Files that were only placed by keyword are re-placed among the remaining systems.
- Built-in systems can be renamed, recoloured or removed like any other. A system's id (shown in the
  editor) never changes, so renaming doesn't break existing skills. Systems are stored in `data/db.json`.

### Onboarding a system's `.env` variables

Every system has a **🔑 Variables** list: the `.env` keys its skills need.

1. **＋ Add system** and type a name. Well-known systems get their usual variables straight away, for example
   *Jira* → `JIRA_URL`, `JIRA_EMAIL`, `JIRA_API_TOKEN`. There are templates for ServiceNow, Power BI, Salesforce,
   Databricks, Slack, Teams, Azure DevOps, Azure, AWS, GCP/BigQuery, dbt Cloud, Airflow, Jenkins, GitLab, Looker,
   Datadog, PagerDuty, SharePoint and Confluence. Other names get `<NAME>_URL` and `<NAME>_TOKEN`.
   **✨ Suggest** adds them later, and **＋ Variable** adds your own.
2. Type the values. Secret ones (🔒) use password fields. Mark the variables skills can't do without as **req**.
3. **✓ Check** lists required variables that still have no value. **Save** then:
   - writes the typed values into `.env`, under a `# ---- <System> ----` section, replacing existing lines in place;
   - adds blank `NAME=` lines to `.env` and, with each hint as a comment, to `.env.example` for teammates.

Values are never sent back to the browser. A saved variable only shows as *saved in .env*; type a new value to replace it.

- **Reminders:** systems with missing required values get a **🔑 setup** badge in the library and a warning in
  the day panel. **🔑 Set up** opens the editor at that system.
- **Runs:** the task log starts with a warning listing what's missing. Runs aren't blocked.
- **SKILL.md:** a system created from a SKILL.md, e.g. `system: Jira`, gets its template variables and `.env` placeholders automatically.
- **Exclusions:** `PATH`, `HOME`, `NODE_*`, `PORT`, `HOST` and `AGENT_CAL_*` can't be set from the app. Values must be single-line.
- **Precedence:** a variable already set in the server's own environment wins over `.env` and shows as *set in environment*.

## Recurring schedules

Click **🔁** on a task in the day panel to make it repeat. You can choose:

- daily, or every N days
- weekdays only (Mon–Fri)
- weekly on chosen days, every N weeks
- monthly on a date (the 29th–31st fall back to the last day in shorter months)
- monthly on the Nth weekday, e.g. *second Wednesday* or *last Friday*

Each schedule has a start date and an optional end date. The dialog previews the next dates.

- Occurrences show up as ordinary tasks marked 🔁. The server keeps the next ~2 months filled in, and any month you browse to is filled in too.
- **Nothing runs by itself.** Occurrences wait for you to press ▶ / *Run day*, and they follow the global Dry run / Live setting.
- ✕ on an occurrence skips that date only. Moving an occurrence to another day keeps it there.
- Editing a schedule re-plans upcoming occurrences that haven't run yet. Past runs and their logs are kept.
- *Stop repeating* removes upcoming occurrences that haven't run. Past ones stay as normal tasks.
- All schedules are listed under **🔁 Repeating** in the skill library. Click one to edit it.

## Skills as `SKILL.md` files

You can add skills as markdown files instead of through the UI. Either drop `.md` files onto the
**Skill library** panel (or use **⬆ .md**), or copy them into [`skills/`](skills/). The folder is watched,
so new, edited and deleted files update the library live. Each one uses YAML frontmatter for
`name` and `description`, plus optional `system`, `executor`, `command`, `executor_args` (extra CLI
args per executor, e.g. a CoCo connection and `--allowed` tool list) and `run_instructions` (extra prompt
text for unattended runs). The markdown body is the
instructions sent to the agent. See [skills/README.md](skills/README.md) for the full format.

File skills show 📄 in the library and are read-only in the UI; edit the file instead. Skills in
`skills/` are committed with the repo. Skills created in the UI stay in `data/db.json`.

**Private skills:** put work- or company-specific skills in `skills/local/<name>/SKILL.md`. That
folder is git-ignored but loaded the same way, and a skill keeps its id when you move it there
(`skills/local/foo` and `skills/foo` are both `md-foo`), so its schedules keep working.

### Secret scan

Whenever a skill is added or changed, Agent Calendar scans every text file in its folder
(`SKILL.md`, `.py`, `.sh`, `.js`, `.sql`, `.json`, `.yaml`, …). Anything sensitive it finds is moved
into `.env`, and the file is rewritten to reference the new variable (e.g. `NIGHTLY_LOAD_CONNECTION`).

- **What counts as sensitive:**
  - Token formats: GitHub, OpenAI/Anthropic, AWS, Slack, JWT/PAT, private keys, and passwords inside URLs.
  - `password` / `token` / `secret` / `api_key` style assignments.
  - With the default `AGENT_CAL_SECRET_SCAN=identifiers`, also environment-specific values: connection names (`-c` / `--connection`), accounts, users, hosts, Snowflake hostnames and emails.
- **How each file type references it:**
  - Markdown/YAML: `${VAR}`. Python: `os.environ["VAR"]`, with `import os` added if needed. JS: `process.env.VAR`. Shell: `${VAR}`, quoted correctly.
  - Other text files (`.sql`, `.json`, …): `${VAR}`. The UI notes this, because whatever reads those files must expand the variable itself.
- **Bookkeeping:**
  - Originals are backed up to `data/secret-backups/` (git-ignored).
  - The variable names are added, with empty values, to `.env.example`, except for private skills in `skills/local/`.
  - A value that's already in `.env` is reused under its existing name.
- **At run time:**
  - `.env` is reloaded and `${VAR}` in `executor_args` is filled in.
  - In the agent prompt, identifiers are filled in, but secrets stay as `${VAR}`. The agent reads secrets from its environment, so they never reach the model, and they're masked as `***` in the logged command.
- **If a value can't be rewritten safely** (e.g. inside a Python bytes literal), it's still added to `.env` and flagged in the library so you can fix the file by hand.

## Execution models

Manage these in ⚙ Settings → **Execution models**. There are two types:

- **CLI agent:** the app launches a binary. Arguments are passed straight to the process with no shell (one per line), using the placeholders
  `{prompt} {command} {workdir} {date} {system} {skill} {skilldir}`.
- **Built-in agent:** the app's own tool-calling agent loop (see [below](#built-in-agent-local-ai-and-api-models)), on Ollama or any OpenAI-compatible chat API.

| Model | Default command |
|---|---|
| githubcopilot | `gh copilot -- -p {prompt} --allow-all-tools` |
| codex | `codex exec --skip-git-repo-check {prompt}` |
| coco | `cortex exec {prompt}` |
| localai | built-in agent on Ollama: `--model qwen3:8b --max-turns 30 --ctx 32768` (see below) |
| local | `sh -c {command}` (the skill's *local shell command*) |
| gemini-cli | `gemini -p {prompt} --yolo` |
| gemini-api | built-in agent on Google's OpenAI-compatible endpoint, `gemini-2.5-flash`, key `GEMINI_API_KEY` |
| openai-api | built-in agent on `https://api.openai.com/v1`, `gpt-4.1-mini`, key `OPENAI_API_KEY` |
| muse | built-in agent on Meta's OpenAI-compatible Llama API, key `META_API_KEY` (see note below) |

The first five are built in: you can edit them but not remove them (**Reset built-ins** restores their commands).

**Adding a model:** choose a template above the list and click **＋ Add model**. Templates: Gemini CLI, Gemini API, OpenAI API,
Anthropic API, Claude Code CLI, Meta Muse, another Ollama model, a custom OpenAI-compatible API (OpenRouter, Groq, Mistral, Azure OpenAI,
LM Studio, vLLM…), or a custom CLI. Type the API key under **🔑 Variables** and **Save**. The key is written to `.env` (and its name to `.env.example`, in a
`# ---- Model: <name> ----` section), and the header chip turns green. Use the model's id (shown next to its name) in a SKILL.md's `executor:` or
`executor_args:`. A model can only be removed once no skill, pending task, schedule or system uses it.

> **Meta Muse:** Meta hasn't published a Muse API endpoint we could verify. The template points at Meta's OpenAI-compatible
> Llama API (`https://api.llama.com/compat/v1`); change `--base-url` and `--model` to match your access.

If a CLI binary isn't found on `PATH`, that task falls back to simulation. An API model whose key isn't set fails with a message telling you where to add it.
Agent executors receive a prompt built from the skill's name, system, description and prompt. Child processes get `AGENT_CAL_DATE`, `AGENT_CAL_SYSTEM` and `AGENT_CAL_SKILL` env vars.

### Built-in agent (Local AI and API models)

**Local AI** runs the skill on a model on your Mac through [Ollama](https://ollama.com), so nothing leaves the machine. API models (Gemini API, OpenAI API, Muse,
custom APIs) use the same loop with `--provider openai --base-url <url> --key-var <ENV_NAME>`. These send the prompt and tool output to that provider. The app runs its own agent loop. The model gets three tools: `run_command`, `read_file` and `list_dir`. It works until it replies with `RESULT: SUCCESS` or `RESULT: FAILED - …`, and a failure marks the task as failed.

- **Model:** `qwen3:8b` by default. The model must support tool calling (`qwen3:*` and `gpt-oss:20b` do). Install one with `ollama pull <model>`.
- **Shell access is off unless allowed.** By default the agent can only read files. Add `--allow "<pattern>"` to let it run matching commands, e.g. `--allow "python3 *"`. Cortex-style lists such as `"Read,Bash(python3 *),SQL"` are also accepted. Commands must match a pattern as a whole, and chaining with `; && | > <`, `$( )` or backticks is blocked. `--allow "*"` permits any command.
- **Options:** `--model`, `--allow` and `--max-turns`. For Ollama: `--ctx` (context window, default 32768) and `--host` (default `$OLLAMA_HOST` or `http://127.0.0.1:11434`). For APIs: `--provider openai`, `--base-url` and `--key-var`. Set them in ⚙ Settings, or per skill with `executor_args.<model id>`. The skill's values win.
- If Ollama isn't running, the app starts `ollama serve` for you. Secrets are masked in the log and in the command output the model sees.

**Orchestration options:** run systems in parallel lanes (sequential within a system) or everything sequentially, optionally stop on the first failure, plus a working directory and a per-task timeout.

## Layout

```
server/   Express API, JSON store (data/db.json), executors, orchestrator, SSE events
web/src/  React UI — Calendar, DayPanel, SkillLibrary, Office (animated SVG), Modals
skills/   SKILL.md skills (skills/local/ is git-ignored for private ones)
```

## Security

- **Keep it on loopback.** The API listens on `127.0.0.1` and has no authentication. Anyone who can
  reach it can run commands as you, with every `.env` credential. Don't set `HOST` to `0.0.0.0`, port-forward
  it, or deploy it as a website. The server prints a warning if `HOST` isn't a loopback address.
- **A skill is code.** Running a skill runs its commands and scripts, and agent executors may get tool
  access. Only add skills you've read and trust, and start new ones in **Dry run**.
- **Secrets stay in `.env`.** The secret scan moves credentials it finds in skills there, values are never
  sent to the browser, and the app sets `.env` to mode 600 when it writes to it.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Contributing

Issues and pull requests are welcome; see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[PolyForm Noncommercial 1.0.0](LICENSE): free for personal, research, education, hobby and
non-profit use. **Commercial use requires a separate license** from the copyright holder; open an issue to ask.
