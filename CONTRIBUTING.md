# Contributing

Keep all contents generic and synthetic. Do not copy private workload source,
names, plans, issue bodies, API captures, evidence or credentials into files,
PRs, logs, summaries, artifacts or caches.

Use the exact Node/npm versions in `package.json` and `.node-version`.

```sh
npm ci --no-audit --no-fund
npm test
npm run lint
npm run typecheck
```

For behavior changes, run a focused failing outcome test before implementation,
then make it pass and rerun affected checks. Setup failures are not behavioral
red tests. Configuration and documentation use real config/link checks, not
dummy unit tests.

Contracts are defined in `orchestrator.schema.json`; keep the dependency-free
interpreter, independent schema tests and semantic constraints consistent.
Additional data contracts must not silently grant readiness or authorization.
No runtime dependencies are needed for validation.

Obtain independent critique of material plans and implementations. Record the
scope, exact revision and disposition of substantive findings; distinguish
agent review from owner approval. Changes to trusted policy and workflow
provenance need particular care.

PRs describe before/after behavior, meaningful red/green evidence, commands and
outcomes, documentation impact and remaining blockers. Purely nonvisual work
uses technical evidence instead of fabricated UI captures. Future UI work
requires actual inspected synthetic visual evidence and component stories.

The only active workflow is owner-authorized synthetic controller validation.
Do not enable schedules or workload processing, provision credentials,
dispatch cloud workers, merge, deploy or change billing without separate
owner authorization.
