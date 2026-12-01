import { existsSync, readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { parse } from 'yaml';
import { expect, it } from 'vitest';

it('keeps validation inactive and credential-free with immutable Actions', () => {
  const root = new URL('../', import.meta.url);
  expect(existsSync(new URL('.github/workflows', root))).toBe(false);
  const source = readFileSync(new URL('.github/workflow-templates/validate.yml', root), 'utf8');
  const workflow = parse(source);
  expect(workflow.permissions).toEqual({ contents: 'read' });
  expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
  expect(source).not.toMatch(/secrets[.[\s]|pull_request_target|workflow_run|upload-artifact|actions\/cache/);
  expect(workflow.jobs.validate['timeout-minutes']).toBe(10);
  for (const step of workflow.jobs.validate.steps) {
    if (step.uses) expect(step.uses).toMatch(/^actions\/(?:checkout|setup-node)@[a-f0-9]{40}$/);
    if (step.uses?.startsWith('actions/checkout@')) {
      expect(step.with['persist-credentials']).toBe(false);
    }
  }
});
