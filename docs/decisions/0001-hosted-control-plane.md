# 0001: Separate trusted coordination from untrusted work

Status: foundation implementation contract; no live workload activation.

## Context and decision

Use short, serialized GitHub Actions reconciliation runs and isolated cloud
workers, not an always-online developer session. Keep the generic controller
public and all workload identity, issue plans, execution state and evidence
private. The public controller must not check out, build or execute workload
source, restore its caches or execute artifacts.

Privileged jobs will use reviewed default-branch code at recorded immutable
revisions. Public PR validation must use synthetic data, read-only permissions
and no workload credential. The owner separately authorized synthetic
controller validation under `.github/workflows/validate.yml`; workload
coordination and schedules remain inactive.

Issue plans remain inspectable without requiring routine human approval.
Workers should challenge legacy designs within issue scope, preserve business
and data invariants, and stop for material scope or sensitive-policy changes.
Independent plan, implementation and verification critique supplements, rather
than replaces, separate visible PR review and owner-controlled merging.

At most three managed issue pipelines may be active. A verified PR waiting
only for owner merge releases a slot but retains its conflicting unmerged
change reservations. Dependency readiness precedes priority. Within the ready
set, numeric `RA` identifier and suffix order precede untagged issue-number
ordering. Priority does not create dependencies.

Linear dependencies may use exact validated unmerged parents and native stacks.
Siblings must not be forced into a chain; joins wait unless one validated
parent contains every required revision. No automatic integration branches.

Keep remote-operation intents and outcomes in authenticated private records.
GitHub comments are not database transactions or atomic locks. Serialize the
controller and reconcile external claims/edits; a lost response must produce
an explicit uncertain hold, not an assumed failure followed by duplicate work.

## Contract boundaries

`orchestrator.schema.json` is the structural source of truth. The runtime
validator interprets only its explicitly supported subset without runtime
packages. Development-only Ajv independently validates the schema and tests
structural conformance. Schema changes introducing unsupported keywords fail.

Local semantic checks additionally reject self-dependencies, repeated
dependency identities, duplicate skill IDs and invalid evidence producer/kind
pairs. Schema-valid data can therefore still fail runtime validation.
Missing prerequisites, actor authentication, scope/acceptance
interpretation, reservations and trust require the later reconciler.

Intake operates on explicitly complete, already-fetched synthetic inventories;
it never validates claims of completeness or completion against a provider.
Recognized legacy dependency declarations are deliberately narrow: malformed,
mixed prose, comments/fences with ambiguous syntax and unsupported links hold
the item rather than imply an empty graph. Native references retain repository
identity, and unsupported cross-repository prerequisites hold the item.
Native child references must be explicitly supplied; local children are
combined with declared children, while cross-repository children hold the
parent and retain their identities. Missing children and prerequisites block affected items. Intake detects
dependency cycles and propagates existing blockers to dependent items; a future
scheduler must enforce these holds and verify dependency readiness. Existing
managed ownership must not be treated as an unclaimed issue. The normalized
`available` field is an unverified input observation, not proof for downstream
admission.

The inactive ready-frontier policy selects only unclaimed open leaves whose
known prerequisites and required child work pass normalized completion checks.
Its prerequisite-topological completion check independently prevents unresolved
cycles from being treated as completed. It sorts dependency-ready RA identifiers
and suffixes before untagged issue numbers. Active planning, implementation, CI,
review, repair and uncertain dispatch all consume one of at most three slots.
Verified PRs waiting only for owner merge release a slot but keep their resource
reservations. Unknown or empty footprints conflict conservatively; path
reservations conflict on ancestor/descendant overlap and semantic keys compare
case-insensitively.

This policy is a pure proposal, not durable coordination. It does not
authenticate completion evidence, persist a reservation or claim, serialize
other actors, enforce atomicity or authorize remote side effects. A future
controller must atomically record intent and ownership, re-read authoritative
state, persist reservations before work, and reconcile uncertain outcomes.

Successful validation is **not readiness or authorization**. In particular,
validating a `success` observation or a recorded readiness stage does not prove
it true. Pure intent-record transitions exist, but no integrated workflow
transition engine or authenticated verification exists yet. The future evidence
verifier must authenticate producer/run identity, retrieve authoritative data
and compare the complete scope/head/direct-base/ultimate-base/dependency/policy
binding. Never trust a worker-provided readiness flag or check name alone.

Inputs must be bounded plain JSON, without getters, inherited fields or
unknown properties. Errors identify the contract, not its private payload.
Use `parseContract` at untrusted serialized-input boundaries: it caps input
at 262,144 UTF-16 code units before JSON parsing and structural traversal.
Future network adapters must independently cap the response stream before
buffering it. `assertContract` operates on already-parsed objects and its
node/depth budget does not bound the cost of reflecting a preallocated object.
Plan check strings are data, never shell commands for the controller to run.
Resource paths are normalized relative paths, not glob expressions or proof
that a write footprint is complete. Empty footprints are not admission approval.

The inactive request builders construct only data for the documented additive
Copilot assignment and dedicated review endpoints. Their repository, branch,
identity and instruction checks are structural, not an authenticated
allowlist, ownership check or permission to send. The resulting data contains
private repository identity and instructions and must not be logged. Before
any future send, independently validate configuration, record durable intent,
and reconcile actual postconditions; a successful response is not proof of
assignment or completed review. A pending review or ambiguous response is not
permission to retry blindly. Actual endpoint availability, token permissions
and cloud behavior still require an authorized pilot.

The inactive public-output primitive emits fixed generic lifecycle messages
and suppresses sink error details. It accepts no private payloads. It cannot
control direct logs, third-party actions, runner metadata or other output
surfaces. Message selection, timing and frequency can themselves leak
information; the trusted caller must account for these channels. This
primitive alone does not establish public/private isolation.

The inactive issue identity reader is a bounded, read-only projection of one
configured repository. It strips issue bodies and other fields but its output
still contains private identities and must never be logged or published.
Responses, pagination and failures are bounded or rejected; it has no retries
or mutation operations. It cannot provide a transactional inventory snapshot
or all metadata needed for intake. A full terminal page without a next link is
held as incomplete rather than assumed complete. Live authentication, provider
semantics and public-output isolation remain unverified.

The single-issue detail reader projects a bounded title, nullable body, state,
update time and assignee identities from the configured issue route. Its result
contains private content and must never appear in public output. It does not
establish complete native dependencies or children, linked PR evidence,
authentic controller ownership, snapshot consistency or readiness. A null body
remains unknown rather than being converted to an empty dependency section.

The bounded native blocked-by and sub-issue readers project repository and
issue identities without bodies, preserving cross-repository relationships. The result remains
private, is not a consistent snapshot or complete intake, and does not
authenticate ownership, completion or readiness. A full terminal page is held
as incomplete. Live endpoint behavior and permissions are not yet proven.

Control input supports only `dry-run` and requires explicit limits. Example
numbers are synthetic, not spending approval or account budget enforcement.
State/evidence schemas are provisional until live API semantics are proven.

## Selective skills

Maintain only a small reviewed catalog with immutable upstream revisions,
content digests and required references. Load the relevant skill lazily at
the current stage; do not install entire collections or execute unreviewed
installers. Impeccable is the intended UI source; Addy Osmani and Matt Pocock
provide relevant engineering guidance without redundant overlap.

Catalog validation does not fetch content, verify reviewer identity, install
skills or prove cloud support. The example catalog is empty: no third-party
skill or reference is bundled, approved or claimed as installed. Before use,
review upstream licenses, instructions, dependencies and actual cloud loading
support. Missing skills must be visible; repository practices remain binding.

The inactive metadata router takes an explicit stage and controlled topics,
subtracts topics already covered by repository guidance, and suggests at most
two catalog entries. It maximizes coverage, then prefers fewer entries and
stable ID ordering; uncovered topics remain visible. Its versioned routing
policy binds to the SHA-256 digest of the canonicalized complete catalog and
each rule's revision and content digest. An omitted catalog entry is
unroutable, not automatically selected. The empty example policy binds to the
empty example catalog.

Routing neither authenticates the policy or its reviewer nor verifies skill
content, references, installation or cloud discovery. The caller must establish
these separately; do not treat a suggestion as an instruction to fetch or use
a skill. Task classification and claims of equivalent repository guidance also
require trustworthy review.

## Consequences and activation

This foundation is locally testable without credentials and intentionally
cannot dispatch workers. A protected controller credential, exact-branch
environment restrictions, CI isolation, independent-review eligibility,
explicit resource ceilings and separately approved synthetic pilots are still
required. Restrict trusted maintainer access: environment restrictions cannot
protect a credential against a maintainer who changes privileged code.

Never merge, enable auto-merge, deploy, access production, alter billing or
bypass protection as part of reconciliation. A bot review is not owner or
human approval. Public standard runner pricing does not eliminate AI usage,
private workload CI costs or storage limits.
