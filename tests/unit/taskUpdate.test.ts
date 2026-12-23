// calm_update resource task: changing fields of a task through the Tasks REST API
// (PATCH /tasks/{id}). Every refusal is checked to happen before any PATCH: net connect is
// disabled and no PATCH is intercepted, so a PATCH that slipped through fails as NETWORK.

import { MockAgent, setGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleCalmUpdate, type UpdateAuditEntry } from '../../src/tools/calmUpdate.js';
import { makeClients, ORIGIN, parse, textOf } from './helpers.js';

const ID = '66666666-6666-6666-6666-666666666666';
const TASK = `/api/calm-tasks/v1/tasks/${ID}`;
const CHANGED = '2026-12-21T17:21:14.105406400Z';
const CREATED = '2026-12-21T17:20:00.000000000Z';
const TIMEBOX = 'abcdef01-2345-4678-9abc-def012345678';
const img = (id: string) => `<img src="/ui/imageServiceAPI/v1/getImage?imageId=${id}" alt="x" />`;

const stored = {
  id: ID,
  displayId: '3-131',
  type: 'CALMTASK',
  title: 'A task',
  description: '<p>orig</p>',
  status: 'CIPTKOPEN',
  subStatus: null,
  priorityId: 30,
  assigneeId: null,
  dueDate: '2027-01-31',
  createdTimestamp: CREATED,
  lastChangedTimestamp: CHANGED,
};

describe('calm_update task', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  const clients = () => makeClients({ updateEnabled: true });
  const call = (changes: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    resource: 'task',
    id: ID,
    changes,
    expected_modified_at: CHANGED,
    ...extra,
  });
  const read = (task: Record<string, unknown> = stored) =>
    agent.get(ORIGIN).intercept({ path: TASK }).reply(200, task);
  const errorOf = (result: Awaited<ReturnType<typeof handleCalmUpdate>>) =>
    JSON.parse(textOf(result)) as { error: string; message: string };

  it('PATCHes only the changed fields to the REST path, and reports before and after', async () => {
    read();
    let sent: unknown;
    agent
      .get(ORIGIN)
      .intercept({
        path: TASK,
        method: 'PATCH',
        body: (body) => {
          sent = JSON.parse(body);
          return true;
        },
      })
      .reply(200, {});
    const after = '2026-12-21T17:30:00.000000000Z';
    read({ ...stored, status: 'CIPTKINP', timeboxId: TIMEBOX, lastChangedTimestamp: after });
    const audit: UpdateAuditEntry[] = [];
    const result = await handleCalmUpdate(
      clients(),
      call({ status: 'CIPTKINP', priorityId: 30, timeboxId: TIMEBOX }),
      (entry) => audit.push(entry),
    );
    // priorityId already holds 30: not sent.
    expect(sent).toEqual({ status: 'CIPTKINP', timeboxId: TIMEBOX });
    expect(parse(result)).toMatchObject({
      updated: true,
      resource: 'task',
      lastChangedTimestamp: after,
      changes: {
        status: { before: 'CIPTKOPEN', after: 'CIPTKINP' },
        timeboxId: { after: TIMEBOX },
      },
    });
    expect(audit).toMatchObject([
      { resource: 'task', outcome: 'applied', modifiedBefore: CHANGED },
    ]);
  });

  it('clears the assignee and the due date with null', async () => {
    read({ ...stored, assigneeId: 'someone' });
    let sent: unknown;
    agent
      .get(ORIGIN)
      .intercept({
        path: TASK,
        method: 'PATCH',
        body: (body) => {
          sent = JSON.parse(body);
          return true;
        },
      })
      .reply(200, {});
    read({ ...stored, dueDate: null });
    await handleCalmUpdate(clients(), call({ assigneeId: null, dueDate: null }));
    expect(sent).toEqual({ assigneeId: null, dueDate: null });
  });

  it.each<[string, string | null, string]>([
    ['timeboxId', null, 'answered 200 and ignored by Cloud ALM'],
    ['description', null, 'stored as the text "null" by Cloud ALM'],
    ['assigneeId', '', 'stored as an empty assignee by Cloud ALM'],
    ['startDate', null, 'not tested on a tenant'],
  ])('refuses %s %j (%s) before any request', async (field, value) => {
    const result = await handleCalmUpdate(clients(), call({ [field]: value }));
    expect(errorOf(result).error).toBe('INVALID_ARGUMENT');
    expect(errorOf(result).message).toContain(field);
  });

  it('refuses a field outside the allowlist, such as moving the task to another project', async () => {
    const result = await handleCalmUpdate(clients(), call({ projectId: ID }));
    expect(errorOf(result).message).toContain('projectId');
  });

  it('refuses a status of another task type, naming the ones that fit, without PATCHing', async () => {
    read();
    const result = await handleCalmUpdate(clients(), call({ status: 'CIPUSOPEN' }));
    expect(errorOf(result).message).toContain('does not fit a task of type CALMTASK');
    expect(errorOf(result).message).toContain('CIPTKINP');
  });

  it('refuses a sub-status on a type that has none, without PATCHing', async () => {
    read();
    const result = await handleCalmUpdate(clients(), call({ subStatus: 'DFC_NEW' }));
    expect(errorOf(result).message).toContain('takes no subStatus');
  });

  it('accepts the sub-status of a defect', async () => {
    read({ ...stored, type: 'CALMDEF', status: 'CIPDFCTOPEN', subStatus: 'DFC_NEW' });
    agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(200, {});
    read({ ...stored, type: 'CALMDEF', subStatus: 'DFC_INP' });
    const result = await handleCalmUpdate(clients(), call({ subStatus: 'DFC_INP' }));
    expect(result.isError).toBeFalsy();
  });

  it('reports a sub-status Cloud ALM moved along with the status', async () => {
    const defect = { ...stored, type: 'CALMDEF', status: 'CIPDFCTINP', subStatus: 'DFC_INP' };
    read(defect);
    agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(200, {});
    read({ ...defect, status: 'CIPDFCTDONE', subStatus: 'DFC_CLOSED' });
    const audit: UpdateAuditEntry[] = [];
    const result = await handleCalmUpdate(clients(), call({ status: 'CIPDFCTDONE' }), (entry) =>
      audit.push(entry),
    );
    expect(parse(result)).toMatchObject({
      changes: { status: { after: 'CIPDFCTDONE' } },
      alsoChangedByCloudAlm: { subStatus: { before: 'DFC_INP', after: 'DFC_CLOSED' } },
    });
    expect(audit[0]?.changes).toHaveProperty('subStatus');
  });

  it('refuses when the task changed since it was read', async () => {
    read({ ...stored, lastChangedTimestamp: '2026-12-21T18:00:00.000000000Z' });
    const result = await handleCalmUpdate(clients(), call({ title: 'New' }));
    expect(errorOf(result).error).toBe('CONFLICT');
    expect(errorOf(result).message).not.toContain('18:00');
  });

  it('compares createdTimestamp while lastChangedTimestamp is null', async () => {
    read({ ...stored, lastChangedTimestamp: null });
    agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(200, {});
    read({ ...stored, title: 'New' });
    const result = await handleCalmUpdate(
      clients(),
      call({ title: 'New' }, { expected_modified_at: CREATED }),
    );
    expect(result.isError).toBeFalsy();
  });

  it('refuses a never-changed task when the caller passes something else', async () => {
    read({ ...stored, lastChangedTimestamp: null });
    const result = await handleCalmUpdate(clients(), call({ title: 'New' }));
    expect(errorOf(result).error).toBe('CONFLICT');
    expect(errorOf(result).message).toContain('createdTimestamp');
  });

  it.each([
    [null, CREATED, 'is still null, nothing was saved'],
    [CHANGED, CHANGED, `is no longer "${CHANGED}"`],
  ])(
    'says how to check an unknown outcome when lastChangedTimestamp was %s',
    async (last, expected, text) => {
      read({ ...stored, lastChangedTimestamp: last });
      agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(500, '');
      const result = await handleCalmUpdate(
        clients(),
        call({ title: 'New' }, { expected_modified_at: expected }),
      );
      expect(errorOf(result).message).toContain('may or may not have been applied');
      expect(errorOf(result).message).toContain(text);
      expect(errorOf(result).message).not.toContain(CREATED);
    },
  );

  it('applies one of two parallel changes with the same timestamp and refuses the other', async () => {
    read();
    let patches = 0;
    agent
      .get(ORIGIN)
      .intercept({ path: TASK, method: 'PATCH' })
      .reply(200, () => {
        patches += 1;
        return {};
      });
    // Read back by the first call, then read by the second.
    const after = { ...stored, title: 'First', lastChangedTimestamp: '2026-12-21T19:00:00Z' };
    read(after);
    read(after);
    const shared = clients();
    const [first, second] = await Promise.all([
      handleCalmUpdate(shared, call({ title: 'First' })),
      handleCalmUpdate(shared, call({ title: 'Second' })),
    ]);
    expect(parse(first)).toMatchObject({ updated: true, changes: { title: { after: 'First' } } });
    expect(errorOf(second).error).toBe('CONFLICT');
    expect(patches).toBe(1);
  });

  it('changes the status of a roadmap task', async () => {
    read({ ...stored, type: 'CALMTMPL' });
    agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(200, {});
    read({ ...stored, type: 'CALMTMPL', status: 'CIPTKINP' });
    const result = await handleCalmUpdate(clients(), call({ status: 'CIPTKINP' }));
    expect(result.isError).toBeFalsy();
  });

  it.each(['CALMQGATE', 'CALMCHKLI'])(
    'refuses any change of a %s, without PATCHing',
    async (type) => {
      read({ ...stored, type });
      const result = await handleCalmUpdate(clients(), call({ title: 'New' }));
      expect(errorOf(result).error).toBe('INVALID_ARGUMENT');
      expect(errorOf(result).message).toContain(type);
    },
  );

  it('refuses a display id, which the Tasks API cannot look up here, before any request', async () => {
    const result = await handleCalmUpdate(clients(), call({ title: 'New' }, { id: '3-131' }));
    expect(errorOf(result).message).toContain('needs the uuid');
  });

  it('refuses a description that drops an image, naming it', async () => {
    read({ ...stored, description: `<p>a</p>${img('aaa')}` });
    const result = await handleCalmUpdate(clients(), call({ description: '<p>shorter</p>' }));
    expect(errorOf(result).message).toContain('imageId:aaa');
  });

  it('names both causes when Cloud ALM answers 403 to a description with images', async () => {
    const withImage = `<p>a</p>${img('aaa')}`;
    read({ ...stored, description: withImage });
    agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(403, '');
    const audit: UpdateAuditEntry[] = [];
    const result = await handleCalmUpdate(
      clients(),
      call({ description: `<p>b</p>${img('aaa')}` }),
      (entry) => audit.push(entry),
    );
    expect(errorOf(result).error).toBe('FORBIDDEN');
    // The 403 has an empty body, so neither cause can be ruled out.
    expect(errorOf(result).message).toContain('contain images');
    expect(errorOf(result).message).toContain('calm-api.tasks.write');
    // Refused before processing: nothing to audit.
    expect(audit).toEqual([]);
  });

  it('keeps the scope hint for a 403 on a change without images', async () => {
    read();
    agent.get(ORIGIN).intercept({ path: TASK, method: 'PATCH' }).reply(403, '');
    const result = await handleCalmUpdate(clients(), call({ title: 'New' }));
    expect(textOf(result)).toContain('calm-api.tasks.write');
  });

  it('refuses active content in a description', async () => {
    read();
    const result = await handleCalmUpdate(
      clients(),
      call({ description: '<p onclick="x()">hi</p>' }),
    );
    expect(errorOf(result).error).toBe('INVALID_ARGUMENT');
  });

  it('refuses when update access is off, without a request', async () => {
    const result = await handleCalmUpdate(
      makeClients({ updateEnabled: false }),
      call({ title: 'x' }),
    );
    expect(result.isError).toBe(true);
  });
});
