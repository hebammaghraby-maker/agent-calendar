---
name: Draft release notes
description: Draft release notes from pull requests merged since the last tag.
system: github
executor: githubcopilot
---

# Draft release notes

1. Find the most recent git tag in the working directory (`git describe --tags --abbrev=0`).
2. List pull requests merged since that tag (`gh pr list --state merged --search "merged:>=<tag date>"`).
3. Group them into **Features**, **Fixes** and **Chores** based on titles and labels.
4. Output the release notes as markdown. Don't create a release or push anything.
