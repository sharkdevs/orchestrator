# Inactive implementation roadmap

This is the public, generic roadmap, not a copy of any private workload plan.
Issue/PR evidence owns actual progress. No live workload processing is enabled.

## Foundation

Establish pinned native-ESM tooling, checked JSDoc, versioned contracts,
synthetic tests and owner-authorized credential-free controller validation.
Add a minimal reviewed skill catalog contract, not third-party skill bundles.
The first PR implements this foundation only.

## Metadata and scheduling

Expand the conservative intake normalizer to cover actual paginated issue
metadata, designated dependency sections, native links, child relationships,
ownership and verified existing implementation evidence.
Distinguish unknown metadata from explicitly empty dependencies. Intake marks
cycles across prerequisites and required child relationships and propagates
blockers to affected dependents without stopping unrelated work; scheduling
must enforce those holds.

The inactive frontier policy proposes dependency-ready work with a hard maximum
of three active pipelines and conservative resource-reservation checks. It is
not yet a durable scheduler: attempts, atomic reservations, ownership and
postcondition reconciliation remain future work. Preserve reservations for
unmerged changes even after a pipeline releases its active slot.

## Adapters, durable coordination and workers

Build allowlisted API adapters and strict public-output boundaries. Test
permission/quota refusals, pagination, rate limits and lost responses without
live access. Bounded identity and single-issue detail readers are inactive
first slices, not a complete issue inventory or a public-output boundary. The
detail projection contains private data and must never be logged or published.
The fixed-message output primitive is also incomplete: direct logs, runner
metadata and timing require separate controls. Reconcile private state, intents
and verified postconditions; uncertain outcomes hold rather than dispatch again.

Prepare the private worker recipe and actual readiness doctor in coordination
with its owners. Require visible plans and rationale, scoped architectural
improvements, independent critique and selective skills. Prove supported
plan/park/continue behavior and permissions in an explicitly authorized
early synthetic feasibility checkpoint before depending on it operationally.

## Review, topology and recovery

Follow current-revision CI and independent review, bounded repairs and
re-review until a PR is verified for owner merge. Resume across terminated
worker sessions and controller restarts. Then select other eligible work.

Support exact validated linear parents, native stacks, explicit sibling
relationships and conservative multi-parent joins. Changed/rejected parents
invalidate affected readiness. Add authenticated pause/resume/retry/adoption
and explicit usage/retention ceilings; a pause does not cancel remote work.

## Activation gates

An authorized operator separately provisions credentials and approves the
cohort, budgets and pilot. Prove automatic workload CI isolation, trusted
workflow provenance, cancellation/missing-result refusal, review eligibility,
skill loading and independent critique. Test complete repair loops, three
pipelines, dependent topology, restart recovery and all public disclosure
surfaces before enabling any schedule or normal workload dispatch.
