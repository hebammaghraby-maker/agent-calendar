import { defaultSystems } from './systems.js';
import { defaultExecutors } from './models.js';

const today = new Date();
const iso = (offset) => {
  const d = new Date(today);
  d.setDate(d.getDate() + offset);
  return d.toLocaleDateString('en-CA');
};

export function seedData() {
  const skills = [
    { id: 'sk-pr', name: 'Triage open PRs', system: 'github', defaultExecutor: 'githubcopilot',
      description: 'Summarise open pull requests and flag stale ones.',
      prompt: 'List open pull requests in the current repo, summarise each in one line and flag any older than 7 days.',
      command: 'gh pr list --limit 20' },
    { id: 'sk-issues', name: 'Groom issues backlog', system: 'github', defaultExecutor: 'codex',
      description: 'Label and prioritise new issues.',
      prompt: 'Review issues opened in the last 24h and suggest labels and priority for each.',
      command: 'gh issue list --limit 20' },
    { id: 'sk-tab-refresh', name: 'Refresh Tableau extracts', system: 'tableau', defaultExecutor: 'local',
      description: 'Trigger extract refresh for sales workbooks.',
      prompt: 'Refresh the Tableau extracts for the Sales workbooks and report status.',
      command: 'echo "tabcmd refreshextracts --workbook Sales" && sleep 2 && echo done' },
    { id: 'sk-tab-qa', name: 'Dashboard QA', system: 'tableau', defaultExecutor: 'githubcopilot',
      description: 'Sanity-check KPI dashboards for anomalies.',
      prompt: 'Check the KPI dashboard data sources for nulls or sudden drops and summarise findings.',
      command: '' },
    { id: 'sk-sf-dq', name: 'Snowflake data-quality checks', system: 'snowflake', defaultExecutor: 'coco',
      description: 'Run DQ checks on core tables.',
      prompt: 'Run row-count and null-rate checks on the core analytics tables and report anything unusual.',
      command: '' },
    { id: 'sk-sf-cost', name: 'Warehouse cost report', system: 'snowflake', defaultExecutor: 'coco',
      description: 'Summarise warehouse credit usage for yesterday.',
      prompt: 'Summarise Snowflake warehouse credit consumption for the last 24 hours by warehouse.',
      command: '' },
    { id: 'sk-desk-clean', name: 'Clean Downloads folder', system: 'desktop', defaultExecutor: 'local',
      description: 'List files older than 30 days in ~/Downloads.',
      prompt: 'List files in ~/Downloads older than 30 days.',
      command: 'find ~/Downloads -maxdepth 1 -mtime +30 | head -20' },
    { id: 'sk-desk-report', name: 'Daily standup notes', system: 'desktop', defaultExecutor: 'codex',
      description: 'Draft standup notes from yesterday\'s activity.',
      prompt: 'Draft concise standup notes (yesterday / today / blockers) based on recent git activity in the working directory.',
      command: '' },
  ];
  const plan = [
    [0, ['sk-pr', 'sk-tab-refresh', 'sk-sf-dq', 'sk-desk-report']],
    [1, ['sk-issues', 'sk-sf-cost', 'sk-desk-clean']],
    [2, ['sk-pr', 'sk-tab-qa', 'sk-sf-dq']],
    [4, ['sk-tab-refresh', 'sk-sf-cost']],
  ];
  const tasks = [];
  let n = 0;
  for (const [off, ids] of plan) {
    ids.forEach((skillId, order) => {
      const skill = skills.find((s) => s.id === skillId);
      tasks.push({ id: `t${++n}`, date: iso(off), skillId, executor: skill.defaultExecutor, order, status: 'pending', lastRun: null });
    });
  }
  return {
    systems: defaultSystems(),
    skills,
    tasks,
    settings: {
      dryRun: true,
      parallelBySystem: true,
      stopOnFailure: false,
      workdir: '',
      timeoutSec: 900,
      executors: defaultExecutors(),
    },
  };
}
