---
name: Local AI workspace report
description: Sample skill for testing the Local AI (Ollama) agent. Read-only summary of the working directory and the skill library.
system: desktop
executor: localai
executor_args:
  # Only this one script may run; everything else the agent does uses read_file / list_dir.
  localai: [--allow, "python3 {skilldir}/workspace_stats.py*", --max-turns, "20"]
run_instructions: >-
  Run the stats script exactly as `python3 <skill_dir>/workspace_stats.py .` (one command, nothing
  chained before or after it). Don't try any other shell commands; use list_dir and read_file instead.
---

# Local AI workspace report

A safe, read-only test of the Local AI executor. It touches nothing outside reading files.

1. Run the stats script on the working directory: `python3 <skill_dir>/workspace_stats.py .`
   It prints JSON with file counts per extension, total size, the largest files and the most recently changed files.
2. Use `list_dir` on the `skills` folder. Then call `read_file` on `skills/<folder>/SKILL.md` for **every**
   sub-folder it lists (not only this skill's folder), and note each skill's `name` and `executor` from the frontmatter.
   Don't write the report until you have read all of them.
3. Reply with a short markdown report:
   - **Workspace:** total files, total size, top 3 file types, the 3 most recently changed files.
   - **Skills:** a table with the columns *Skill*, *Executor*.
   - One sentence on anything that looks unusual (for example very large files), or "Nothing unusual".
