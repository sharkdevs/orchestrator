import { describe, expect, it } from 'vitest';
import { assignmentRequest, reviewRequest } from '../src/agent-requests.mjs';

describe('inert Copilot request shapes', () => {
  it('builds an additive assignment for exactly the configured repository', () => {
    expect(assignmentRequest('example/synthetic', 17, 'parent/branch', 'Synthetic instructions', 'issue-worker')).toEqual({
      method: 'POST',
      url: 'https://api.github.com/repos/example/synthetic/issues/17/assignees',
      headers: {
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2022-11-28'
      },
      body: {
        assignees: ['copilot-swe-agent[bot]'],
        agent_assignment: {
          target_repo: 'example/synthetic',
          base_branch: 'parent/branch',
          custom_instructions: 'Synthetic instructions',
          custom_agent: 'issue-worker'
        }
      }
    });
  });

  it('targets the dedicated Copilot review endpoint without specifying human reviewers', () => {
    expect(reviewRequest('example/synthetic', 19)).toEqual({
      method: 'POST',
      url: 'https://api.github.com/repos/example/synthetic/pulls/19/copilot-code-review',
      headers: {
        accept: 'application/vnd.github+json',
        'content-type': 'application/json',
        'x-github-api-version': '2026-03-10'
      },
      body: {}
    });
  });

  it('rejects invalid repository, identity and branch inputs without echoing private data', () => {
    const invalid = [
      () => assignmentRequest('example/../private-sentinel', 1, 'main', 'x', 'issue-worker'),
      () => assignmentRequest('example/synthetic', 0, 'main', 'x', 'issue-worker'),
      () => assignmentRequest('example/synthetic', 1, '../private-sentinel', 'x', 'issue-worker'),
      () => assignmentRequest('example/synthetic', 1, 'main.lock', 'x', 'issue-worker'),
      () => assignmentRequest('example/synthetic', 1, 'main', 'x', 'agent/private-sentinel'),
      () => reviewRequest('example/synthetic', Number.MAX_SAFE_INTEGER + 1)
    ];
    for (const invoke of invalid) {
      expect(invoke).toThrowError(/^Invalid request parameters$/);
    }
  });

  it('accepts a normal dotted dependency branch and rejects malformed Unicode', () => {
    expect(assignmentRequest('example/synthetic', 1, 'feature/release-1.2', 'ok', 'issue-worker')
      .body.agent_assignment.base_branch).toBe('feature/release-1.2');
    expect(assignmentRequest('example/synthetic', 1, 'feature/café', 'ok', 'issue-worker')
      .body.agent_assignment.base_branch).toBe('feature/café');
    expect(() => assignmentRequest('example/synthetic', 1, 'main', '\ud800', 'issue-worker'))
      .toThrowError(/^Invalid request parameters$/);
    expect(() => assignmentRequest('example/synthetic', 1, 'feature/\ud800', 'ok', 'issue-worker'))
      .toThrowError(/^Invalid request parameters$/);
  });

  it('rejects oversized or invalid instructions without returning them in errors', () => {
    for (const text of ['', 'x'.repeat(4097), 'bad\u0000private-sentinel', 'é'.repeat(2049)]) {
      expect(() => assignmentRequest('example/synthetic', 1, 'main', text, 'issue-worker'))
        .toThrowError(/^Invalid request parameters$/);
    }
  });
});
