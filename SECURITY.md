# Security policy

Agent Calendar is a **local** tool: it runs shell commands and agent CLIs with the credentials in
your `.env`, and its API has no authentication. It's designed to listen on `127.0.0.1` only.

## Reporting a vulnerability

Please **don't open a public issue**. Use GitHub's private reporting instead: the repository's
**Security** tab → **Report a vulnerability**. Include steps to reproduce and the impact you see.
You'll get a reply within a few days.

## In scope

- Ways for a web page, another local user or a network peer to reach the API or run commands.
- Secrets leaking to the browser, the run log, the model prompt, git, or `.env.example`.
- Bypasses of the Local AI `--allow` command restrictions or of the `.env` write validation.

## Out of scope

- Setting `HOST` to a non-loopback address (the README and server warn against it).
- Skills doing what their own code says. A skill is code; only run skills you trust.
