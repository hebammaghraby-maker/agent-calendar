# Contributing

Thanks for helping! Bug reports, skill examples and pull requests are welcome.

## Setup

```bash
./setup.sh                  # .venv with Node inside, npm deps, UI build; also enables the git hooks
source .venv/bin/activate
npm run dev                 # API on :5174, UI with hot reload on http://localhost:5173
npm test                    # backend tests (also run in CI with the UI build)
```

## Guidelines

- Keep changes focused, and add a test under `server/*.test.js` for new or fixed server behaviour.
- **Never commit secrets or company-specific details.** `.env`, `data/` and `skills/local/` are
  git-ignored; put private skills in `skills/local/`. The pre-commit hook runs
  [gitleaks](https://github.com/gitleaks/gitleaks) when it's installed (`brew install gitleaks`).
- Sample skills in `skills/` must run on any machine: no internal hostnames, accounts or databases.
- The API must stay loopback-only and must never return `.env` values to the browser.

## License of contributions

The project uses the [PolyForm Noncommercial 1.0.0](LICENSE) license. By submitting a pull
request, you agree that your contribution is licensed under the same terms, and that the copyright
holder may also offer it under separate commercial licenses.
