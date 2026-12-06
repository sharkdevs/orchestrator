# Orchestrator

Generic hosted issue orchestration controller.

**Inactive workload-controller foundation.** No live dispatch or schedules are enabled.
This project is not yet a running coordinator.

Keep workload credentials, private plans and execution evidence out of this public repository.

## Available now

- Dependency-free, bounded validation of versioned work-item, plan, state,
  evidence, dry-run control and reviewed skill-catalog contracts.
- Published JSON Schema with independently checked synthetic examples and tests.
- Pure, conservative intake normalization for explicitly complete inventories.
- A deterministic ready-frontier policy with a hard three-active-pipeline cap
  and conservative path/semantic reservation checks.
- Pinned native-ESM, checked-JSDoc development tooling.
- Owner-authorized credential-free synthetic validation under `.github/workflows`.
- Inert request-data builders for additive agent assignment and Copilot review.
- An inactive metadata-only selector for a small reviewed skill catalog.
- Bounded read-only issue identity, single-issue detail, native blocked-by and
  sub-issue relationship projections.
- A bounded, private issue-timeline PR cross-reference projection.
- An inactive structural evaluator for current-binding evidence claims.
- A side-effect-free synthetic dry-run composition of intake and frontier.
- Pure intent-record transitions for preparation, uncertainty and confirmation.

Validation and normalization check structure and local relationships, **not authenticity,
readiness or permission to act**. There is no integrated authenticated API
adapter, scheduler, state transition engine, skill loader or runtime entrypoint
yet. Request-data builders do not send requests or authorize any side effects.
Use `parseContract(kind, jsonText)` for bounded untrusted JSON parsing, or
`assertContract(kind, value)` for an already-parsed plain JSON value.

Intake accepts an explicitly complete, already-fetched inventory and never
contacts GitHub. It requires explicitly supplied native child references and
preserves their repository identities, native prerequisites, ownership and
explicit completion claims. Unsupported/ambiguous dependency prose,
cross-repository links and missing references produce holds.
Null issue bodies hold the affected dependency graph rather than becoming an
empty declaration. A null legacy child list likewise holds the affected issue
and its dependents while preserving known native children. Its `kind` reflects
known links only; consumers must honor blockers rather than infer an empty child
set from `kind`. A closed duplicate does not establish completion.
The caller must authenticate source data, establish actual pagination and
completion evidence, and respect every blocker. Normalization identifies
dependency cycles and propagates blockers to affected descendants; it does not
schedule work or establish evidence that a parent is usable.

The issue-detail reader returns private titles, bodies and assignee identities;
never log or publish its result. A missing body remains `null`, not an empty
dependency declaration. The projection is not a complete inventory, a
transactional snapshot, proof of ownership or authorization to act.

The PR-detail reader returns private head and base identities and revisions;
never log or publish them. Its projection does not prove issue linkage, CI,
review, ownership, readiness or authorization to act.

The timeline reader exposes private, repository-qualified PR candidates only.
It does not establish closing links, enumerate all implementation PRs, prove
acceptance or provide a consistent snapshot. Empty results are not evidence
that an issue has no implementation. External references are returned but are
never fetched by the reader. Malformed cross-references fail the whole read
rather than being discarded.

The review reader returns token-scoped private reviewer and revision metadata;
never publish it. A full final page without a next link is held as incomplete.
It does not retrieve findings or prove independence, review completion,
readiness or permission to act.

The native closing-PR reader uses a fixed GraphQL query and includes closed
PRs. Its repository-qualified results are private, may depend on token
visibility, and are not a stable snapshot or exhaustive implementation or
acceptance evidence. Inaccessible or inconsistent nodes/counts fail the read;
this fail-closed behavior has not been validated with private-token fixtures.
It never follows returned repository references.

The workflow-run reader returns token-scoped private metadata; never publish it.
It does not prove which PR or base was tested, enumerate required jobs,
authenticate the workflow's provenance, or establish readiness.

The evidence evaluator checks already-parsed synthetic claims for the complete
binding and required successful evidence kinds. It does not authenticate
producers, outcomes, findings, source runs or serialization, and a complete
result is not readiness or permission to act.

Dry-run decisions contain private issue identities and must not be published.
Dry-run checks a supplied control and honors pause, but does not authenticate
inventory, reservations or completion, enforce spending limits, persist claims,
send requests or authorize dispatch.

Intent transitions do not persist records, serialize writers, send requests or
verify postconditions. Persist the prepared and uncertain states before remote
side effects, reconcile authoritative results, and never retry an uncertain
operation blindly. These helpers alone cannot provide exactly-once execution.

The relationship readers preserve repository identity, including external
references, and their output is private. They do not retrieve legacy
declarations, ownership or implementation evidence; an empty result alone is
not proof of readiness. A full terminal page is held as incomplete.

The frontier policy is pure and proposes eligible unclaimed open leaves only
when all prerequisites pass normalized completion checks. It sorts dependency-ready
RA work before untagged work, counts planning through repair as active, and
retains reservations for verified PRs awaiting owner merge. Unknown footprints
conflict conservatively. Its completion check will not count unresolved cycles
as completed, but it does not report cycle members or propagate cycle blockers.
It does not persist ownership or reservations atomically and is not a scheduler,
lock or authorization to dispatch.

The inactive issue-observation helper combines detail and native relationships
and re-reads detail to detect some intervening changes. It fails on an exhausted
request budget, incomplete reads or changed detail, but cannot detect every
relationship race or a change that reverts between reads, and is not a
consistent snapshot or complete inventory. It allows at most 20 requests;
each response is bounded to 1 MB by the underlying reader. It does not infer
ownership, legacy children, completion or readiness. Its output is private and
must not be logged or published.

The inactive inventory-observation helper composes identity and issue reads,
rechecking identities after observation. It detects some changes and applies
limits of 100 issues, 500 requests and a 60-second default deadline; the
deadline requires a transport that honors abort signals. Each response is
limited to 1 MB. Identity listing can consume the request budget before the
issue limit is checked. Edits to previously observed issues, relationship
changes and reverted changes can go undetected. It does not establish a
consistent snapshot, complete linkage, ownership or readiness. Its output is
private and is not an input to the normalizer without separately established
complete metadata.

```js
import { assertContract } from './src/contract.mjs';

assertContract('workItem', {
  schemaVersion: 1,
  issueNumber: 23,
  scopeDigest: 'b'.repeat(64),
  kind: 'leaf',
  prerequisites: [],
  acceptance: ['Synthetic outcome']
});
```

Use the versions in `.node-version` and `package.json`, then:

```sh
npm ci --no-audit --no-fund
npm test
npm run lint
npm run typecheck
```

Synthetic validation can run on controller PRs, pushes to the default branch
and manual dispatch. It does not access a workload repository or credential.

See [contributing](CONTRIBUTING.md), the [public roadmap](docs/roadmap.md) and
the [control-plane decision](docs/decisions/0001-hosted-control-plane.md).
The configuration example is synthetic and paused; it does not approve any
spending or enable execution. The empty skill catalog installs nothing.
The empty routing example suggests no skills; a suggestion does not prove that
the skill is approved, present, safe, loaded or usable in the cloud.

The synthetic CI-claim evaluator checks a supplied run and complete job-list
claim against supplied required jobs, selected run/attempt and revision. Every
job, including an optional job, must include `headSha` and claim the same run,
attempt and revision. Hexadecimal revision comparisons ignore case.
Skipped required jobs fail; revisions currently require 40 hexadecimal digits.
The caller must establish the authoritative current run and attempt. This does
not authenticate claims, prove the tested PR/base or authorize action. Pass
only freshly parsed JSON data, not proxies or other executable objects.

The workflow-attempt job reader returns token-scoped private metadata. It fails
closed when attempt identity or pagination is incomplete and is not a stable
snapshot, current-attempt proof, provenance, PR/base linkage or readiness.
An unknown job status or conclusion fails closed.
Partial reruns may not include jobs from earlier attempts; missing required
jobs must not be interpreted as success.

No open-source license has been selected yet; public visibility is not a
license grant. Third-party skill contents are not bundled.
