export const sha = 'a'.repeat(40);
export const digest = 'b'.repeat(64);

export const workItem = {
  schemaVersion: 1,
  issueNumber: 23,
  scopeDigest: digest,
  kind: 'leaf',
  prerequisites: [5, 9],
  acceptance: ['Synthetic outcome']
};

export const plan = {
  schemaVersion: 1,
  issueNumber: 23,
  scopeDigest: digest,
  base: sha,
  policyDigest: digest,
  dependencies: [{ issueNumber: 5, revision: sha }],
  approach: 'Implement a bounded synthetic slice.',
  rationale: 'Keep coupled changes atomic.',
  alternatives: ['Leave the current behavior unchanged.'],
  risks: [],
  checks: ['npm test'],
  resources: { paths: ['src/example.mjs'], semantic: ['example-contract'] }
};

export const state = {
  schemaVersion: 1,
  issueNumber: 23,
  scopeDigest: digest,
  ownerId: 'controller',
  attemptId: 'attempt-one',
  controllerRevision: sha,
  stage: 'planning',
  attempts: 1,
  repairs: 0,
  resources: { paths: [], semantic: [] },
  intent: { id: 'dispatch-one', operation: 'assignment', status: 'prepared' }
};

export const evidence = {
  schemaVersion: 1,
  id: 'check-one',
  kind: 'ci',
  producer: 'trusted-ci',
  sourceId: 321,
  binding: {
    issueNumber: 23,
    scopeDigest: digest,
    head: sha,
    directBase: sha,
    ultimateBase: sha,
    dependencies: [{ issueNumber: 5, revision: sha }],
    policyDigest: digest
  },
  outcome: 'success'
};

export const control = {
  schemaVersion: 1,
  mode: 'dry-run',
  maxActive: 3,
  paused: true,
  limits: {
    attempts: 2,
    repairs: 2,
    reviews: 3,
    openPullRequests: 4,
    stackDepth: 3,
    actionsPerRun: 3,
    runnerMinutesPerRun: 5,
    runsPerDay: 4,
    retentionDays: 1
  }
};

export const skillCatalog = {
  schemaVersion: 1,
  skills: [{
    id: 'synthetic-ui',
    description: 'Synthetic catalog entry, not an installed skill.',
    source: 'pbakaus/impeccable',
    revision: sha,
    path: 'example/SKILL.md',
    contentDigest: digest,
    reviewedBy: 'synthetic-reviewer',
    stages: ['ui'],
    references: []
  }]
};

export const skillRoutingPolicy = {
  schemaVersion: 1,
  catalogDigest: digest,
  rules: [{
    skillId: 'synthetic-ui',
    revision: sha,
    contentDigest: digest,
    topics: ['ui']
  }]
};

export const validContracts = { workItem, plan, state, evidence, control, skillCatalog, skillRoutingPolicy };
