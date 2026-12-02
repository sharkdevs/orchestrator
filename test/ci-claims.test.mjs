import { describe, expect, it } from 'vitest';
import { evaluateCiClaims } from '../src/ci-claims.mjs';

const sha = 'a'.repeat(40);
const input = () => ({
  expected: { workflowId: 7, runId: 11, attempt: 2, event: 'pull_request',
    revision: sha, requiredJobs: ['build', 'test'] },
  run: { id: 11, workflowId: 7, attempt: 2, event: 'pull_request', headSha: sha,
    status: 'completed', conclusion: 'success' },
  complete: true,
  jobs: [
    { id: 1, runId: 11, attempt: 2, headSha: sha, name: 'build', status: 'completed', conclusion: 'success' },
    { id: 2, runId: 11, attempt: 2, headSha: sha, name: 'test', status: 'completed', conclusion: 'success' }
  ]
});

describe('synthetic CI claim evaluation', () => {
  it('accepts only a complete matching successful claim set', () => {
    expect(evaluateCiClaims(input())).toEqual({ complete: true, blockers: [] });
    const incomplete = input();
    incomplete.complete = false;
    expect(evaluateCiClaims(incomplete)).toMatchObject({ complete: false, blockers: ['incomplete-jobs'] });
    const missing = input();
    missing.jobs.pop();
    expect(evaluateCiClaims(missing)).toMatchObject({ complete: false, blockers: ['missing-job'] });
  });

  it('holds stale, incorrect or unsuccessful run claims', () => {
    for (const patch of [
      { workflowId: 8 }, { id: 12 }, { attempt: 1 },
      { event: 'push' }, { headSha: 'b'.repeat(40) }
    ]) {
      const value = input();
      Object.assign(value.run, patch);
      expect(evaluateCiClaims(value).blockers).toContain('run-binding-mismatch');
    }
    const superseded = input();
    superseded.run.attempt = 1;
    superseded.jobs.forEach((job) => { job.attempt = 1; });
    expect(evaluateCiClaims(superseded)).toEqual({ complete: false, blockers: ['run-binding-mismatch'] });
    const oldRun = input();
    oldRun.run.id = 10;
    oldRun.jobs.forEach((job) => { job.runId = 10; });
    expect(evaluateCiClaims(oldRun)).toEqual({ complete: false, blockers: ['run-binding-mismatch'] });
    const oldRevision = input();
    oldRevision.run.headSha = 'b'.repeat(40);
    oldRevision.jobs.forEach((job) => { job.headSha = 'B'.repeat(40); });
    expect(evaluateCiClaims(oldRevision)).toEqual({ complete: false, blockers: ['run-binding-mismatch'] });
    for (const [status, conclusion] of [
      ['queued', null], ['completed', 'failure'], ['completed', 'cancelled'],
      ['completed', 'skipped'], ['completed', 'action_required']
    ]) {
      const value = input();
      Object.assign(value.run, { status, conclusion });
      expect(evaluateCiClaims(value)).toMatchObject({ complete: false, blockers: ['run-unsuccessful'] });
    }
  });

  it('holds unsuccessful, stale-attempt and duplicate required jobs', () => {
    for (const [patch, blocker] of [
      [{ status: 'completed', conclusion: 'cancelled' }, 'job-unsuccessful'],
      [{ status: 'completed', conclusion: 'skipped' }, 'job-unsuccessful'],
      [{ status: 'in_progress', conclusion: null }, 'job-unsuccessful'],
      [{ runId: 12 }, 'job-binding-mismatch'], [{ attempt: 1 }, 'job-binding-mismatch'],
      [{ headSha: 'b'.repeat(40) }, 'job-binding-mismatch']
    ]) {
      const value = input();
      Object.assign(value.jobs[0], patch);
      expect(evaluateCiClaims(value)).toEqual({ complete: false, blockers: [blocker] });
    }
    const duplicate = input();
    duplicate.jobs.push({ ...duplicate.jobs[0], id: 3 });
    expect(evaluateCiClaims(duplicate)).toMatchObject({ complete: false, blockers: ['duplicate-job'] });
    const additionalJob = input();
    additionalJob.jobs.push({ ...additionalJob.jobs[0], id: 3, name: 'optional', headSha: 'b'.repeat(40) });
    expect(evaluateCiClaims(additionalJob)).toEqual({ complete: false, blockers: ['job-binding-mismatch'] });
    const uppercase = input();
    uppercase.jobs[0].headSha = sha.toUpperCase();
    expect(evaluateCiClaims(uppercase)).toEqual({ complete: true, blockers: [] });
  });

  it('rejects malformed or executable inputs without invoking getters', () => {
    const value = input();
    let invoked = false;
    Object.defineProperty(value.run, 'headSha', { enumerable: true, get() { invoked = true; return sha; } });
    expect(() => evaluateCiClaims(value)).toThrow('INVALID_CI_INPUT');
    expect(invoked).toBe(false);
    const missingRequirements = input();
    missingRequirements.expected.requiredJobs = [];
    expect(() => evaluateCiClaims(missingRequirements)).toThrow('INVALID_CI_INPUT');
    const malformedRevision = input();
    malformedRevision.jobs[0].headSha = 'not-a-revision';
    expect(() => evaluateCiClaims(malformedRevision)).toThrow('INVALID_CI_INPUT');
  });
});
