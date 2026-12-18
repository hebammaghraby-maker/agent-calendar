# Skills folder

Every `SKILL.md` in this folder (any depth) and every loose `*.md` file at this level becomes a
skill in Agent Calendar. The app watches the folder, so adding, editing or deleting a file updates
the library immediately. You can also drop `.md` files onto the **Skill library** panel in the UI,
which saves them here as `<name>/SKILL.md`.

```markdown
---
name: Snowflake data-quality checks          # required (or use a `# Heading`)
description: Row-count and null-rate checks    # shown in the library
system: snowflake      # optional: a system id or name, e.g. github, tableau, snowflake, desktop, or a new one like Jira
                       # (unknown names are added as new systems; guessed from keywords if omitted)
executor: coco         # optional default model: githubcopilot | codex | coco | localai | local
command: ./check.sh    # optional shell command, used only by the Local executor
executor_args:         # optional extra CLI args per executor, appended to the Settings template
  coco: [-c, MY_CONNECTION, --allowed, "Read,Bash(python3 *),SQL"]
  localai: [--model, "gpt-oss:20b", --allow, "python3 *"]   # Local AI: model + shell allowlist
run_instructions: >-   # optional text added to the agent prompt for scheduled (unattended) runs
  Auto-apply only when the preview shows no risky changes; otherwise report and stop.
---

Markdown body = the instructions sent to the agent (Copilot / Codex / CoCo).
```

- `system`, `executor` and `command` can also go under a `metadata:` block, matching the
  Agent Skills format, so existing skills from other tools work unchanged.
- Agents are told the skill's folder path so they can use scripts or references stored beside
  `SKILL.md`. Local commands get it as `$AGENT_CAL_SKILL_DIR`.
- A skill's ID comes from its folder (or file) name. Keep that stable and calendar entries stay linked
  even if you rename the skill.
- Scheduled runs are unattended, so agent CLIs can't ask permission. `cortex exec` rejects any
  tool that isn't allowed by `--allowed`, and once a tool is rejected it stays blocked for the rest of the run.
  In those patterns the SQL tool is named `SQL`, and `Bash(python3 *)` only matches commands that
  *start* with `python3`, so no `cd … &&` in front. Use `run_instructions` to spell out the exact commands.
  `executor_args` placeholders (`{skilldir}`, `{date}`, …) are substituted like the Settings templates.
- Files that fail to parse are listed with the error at the top of the library.
- Don't paste credentials or connection names into skills. If you do, the secret scan moves them into
  `.env` and replaces them with `${VAR}` (see the main README's *Secret scan* section).
