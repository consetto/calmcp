import { MockAgent, setGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleCalmAnalytics } from '../../src/tools/calmAnalytics.js';
import { handleCalmGet } from '../../src/tools/calmGet.js';
import { handleCalmList } from '../../src/tools/calmList.js';
import { handleCalmResources } from '../../src/tools/calmResources.js';
import { responseBudget } from '../../src/tools/result.js';
import { makeClients, ORIGIN, parse, textOf } from './helpers.js';

describe('handleCalmList', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    // A leftover interceptor is a request the code stopped making.
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  it('rejects an unknown resource without a network call', async () => {
    const result = await handleCalmList(makeClients(), { resource: 'nope' });
    expect(result.isError).toBe(true);
  });

  it('enforces required params for REST resources (tasks needs project_id)', async () => {
    const result = await handleCalmList(makeClients(), { resource: 'tasks' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('project_id');
  });

  it('lists defects via the tasks resource with task_type=CALMDEF', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: '/api/calm-tasks/v1/tasks?projectId=p1&type=CALMDEF&status=CIPDFCTOPEN&limit=500',
      })
      .reply(200, [{ id: 'd1', type: 'CALMDEF' }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      task_type: 'CALMDEF',
      status: 'CIPDFCTOPEN',
    });
    expect(result.isError).toBeFalsy();
    expect(parse(result)).toEqual([{ id: 'd1', type: 'CALMDEF' }]);
  });

  it('lists an OData resource with query options', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-features/v1/Features?$top=3' })
      .reply(200, { value: [{ uuid: '1' }] });

    const result = await handleCalmList(makeClients(), { resource: 'features', top: 3 });
    expect((parse(result) as { value: unknown[] }).value).toHaveLength(1);
  });

  it('sends an accepted rest_filters key unchanged', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: '/api/calm-landscape/v1/landscapeObjects?objectType=BusinessService&limit=500',
      })
      .reply(200, [{ objectType: 'BusinessService' }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'landscape_objects',
      rest_filters: { objectType: 'BusinessService' },
    });
    expect(parse(result)).toEqual([{ objectType: 'BusinessService' }]);
  });

  it('resolves task feature assignments (recipe step 1)', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks/Y/featureAssignments' })
      .reply(200, [{ featureId: 'f1' }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'task_feature_assignments',
      task_id: 'Y',
    });
    expect(parse(result)).toEqual([{ featureId: 'f1' }]);
  });

  it('projects REST records to the requested fields', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&type=CALMUS&limit=500' })
      .reply(200, [{ id: 'u1', displayId: '3-1', title: 'One', customField1: null }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      task_type: 'CALMUS',
      fields: 'displayId,title',
    });
    expect(parse(result)).toEqual([{ displayId: '3-1', title: 'One' }]);
  });

  it('rejects an unknown name in fields instead of returning empty objects', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&limit=500' })
      .reply(200, [{ id: 'u1', displayId: '3-1' }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      fields: 'displayId,sprint',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('sprint');
  });

  it('filters tasks by timebox_id, paging through the project', async () => {
    const page = (n: number, timeboxId: string) =>
      Array.from({ length: n }, (_, i) => ({ displayId: `3-${i}`, timeboxId }));
    // A short page ends the paging loop, so one full page plus a short one exercises both.
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&type=CALMUS&offset=0&limit=500' })
      .reply(200, [...page(499, 'other'), { displayId: '3-hit', timeboxId: 't5' }]);
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&type=CALMUS&offset=500&limit=500' })
      .reply(200, [{ displayId: '3-late', timeboxId: 't5' }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      task_type: 'CALMUS',
      timebox_id: 't5',
    });
    expect(parse(result)).toEqual([
      { displayId: '3-hit', timeboxId: 't5' },
      { displayId: '3-late', timeboxId: 't5' },
    ]);
  });

  it('resolves timebox_name against the project timeboxes', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-projects/v1/projects/p1/timeboxes' })
      .reply(200, [
        { id: 't5', name: 'Sprint 5' },
        { id: 't6', name: 'Sprint 6' },
      ]);
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&offset=0&limit=500' })
      .reply(200, [
        { displayId: '3-1', timeboxId: 't5' },
        { displayId: '3-2', timeboxId: 't6' },
      ]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      timebox_name: 'Sprint 5',
    });
    expect(parse(result)).toEqual([{ displayId: '3-1', timeboxId: 't5' }]);
  });

  it('reports the known timeboxes when the name does not match', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-projects/v1/projects/p1/timeboxes' })
      .reply(200, [{ id: 't5', name: 'Sprint 5' }]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      timebox_name: 'Sprint 99',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('Sprint 5');
  });

  it('rejects a timebox filter on a non-task resource without a network call', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'projects',
      timebox_id: 't5',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('tasks');
  });

  it('rejects timebox_id and timebox_name together', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      timebox_id: 't5',
      timebox_name: 'Sprint 5',
    });
    expect(result.isError).toBe(true);
  });

  it('combines the timebox filter with a field projection', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&offset=0&limit=500' })
      .reply(200, [
        { displayId: '3-1', title: 'One', timeboxId: 't5', customField1: null },
        { displayId: '3-2', title: 'Two', timeboxId: 't6', customField1: null },
      ]);

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      timebox_id: 't5',
      fields: 'displayId,title',
    });
    expect(parse(result)).toEqual([{ displayId: '3-1', title: 'One' }]);
  });
});

describe('handleCalmGet', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    // A leftover interceptor is a request the code stopped making.
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  it('gets a feature by uuid', async () => {
    const uuid = '11111111-1111-1111-1111-111111111111';
    agent
      .get(ORIGIN)
      .intercept({ path: `/api/calm-features/v1/Features/${uuid}` })
      .reply(200, { uuid, title: 'F' });

    const result = await handleCalmGet(makeClients(), { resource: 'feature', id: uuid });
    expect((parse(result) as { uuid: string }).uuid).toBe(uuid);
  });

  /** Intercept the display-id lookup of features and answer with these rows. */
  const featureLookup = (displayId: string, rows: unknown[]) =>
    agent
      .get(ORIGIN)
      .intercept({
        path: (path) =>
          path.startsWith('/api/calm-features/v1/Features?') &&
          new URLSearchParams(path.split('?')[1]).get('$filter') ===
            `displayId eq '${displayId}'` &&
          new URLSearchParams(path.split('?')[1]).get('$top') === '2',
      })
      .reply(200, { value: rows });

  it('resolves a feature by display id, then reads it by its key', async () => {
    featureLookup('6-123', [{ uuid: '11111111-2222-4333-8444-555555555555', displayId: '6-123' }]);
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-features/v1/Features/11111111-2222-4333-8444-555555555555' })
      .reply(200, {
        uuid: '11111111-2222-4333-8444-555555555555',
        displayId: '6-123',
        title: 'Close periods',
      });

    const result = await handleCalmGet(makeClients(), { resource: 'feature', id: '6-123' });
    expect(parse(result)).toMatchObject({ displayId: '6-123', title: 'Close periods' });
  });

  it('refuses a display id two features carry, never picking one', async () => {
    featureLookup('6-123', [
      { uuid: '11111111-2222-4333-8444-555555555555', displayId: '6-123' },
      { uuid: '11111111-2222-4333-8444-666666666666', displayId: '6-123' },
    ]);
    const result = await handleCalmGet(makeClients(), { resource: 'feature', id: '6-123' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('exactly one');
  });

  it('refuses a lookup answered with another object, as if the filter had been ignored', async () => {
    featureLookup('6-123', [{ uuid: '11111111-2222-4333-8444-555555555555', displayId: '6-1' }]);
    const result = await handleCalmGet(makeClients(), { resource: 'feature', id: '6-123' });
    expect(parse(result)).toMatchObject({ error: 'UPSTREAM_ERROR', retryable: false });
  });

  it('gets a task (defect) by id via REST', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks/d1' })
      .reply(200, { id: 'd1', type: 'CALMDEF' });

    const result = await handleCalmGet(makeClients(), { resource: 'task', id: 'd1' });
    expect((parse(result) as { id: string }).id).toBe('d1');
  });
});

describe('handleCalmAnalytics', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    // A leftover interceptor is a request the code stopped making.
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  it('queries the Defects provider with a filter and never sends $orderby', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: "/api/calm-analytics/v1/odata/v4/analytics/Defects?$filter=status%20eq%20'CIPDFCTOPEN'",
      })
      .reply(200, { value: [{ id: 'd1' }] });

    const result = await handleCalmAnalytics(makeClients(), {
      provider: 'Defects',
      filter: "status eq 'CIPDFCTOPEN'",
    });
    expect((parse(result) as { value: unknown[] }).value).toHaveLength(1);
  });
});

describe('handleCalmResources', () => {
  it('returns the full catalog with code lists and recipes', () => {
    const catalog = parse(handleCalmResources({})) as {
      listResources: unknown[];
      analyticsProviders: string[];
      codeLists: {
        taskTypes: { code: string }[];
        taskStatuses: { code: string }[];
        taskSubStatuses: { code: string }[];
      };
      recipes: unknown[];
    };
    expect(catalog.listResources.length).toBeGreaterThan(10);
    expect(catalog.analyticsProviders).toContain('Defects');
    expect(catalog.codeLists.taskTypes.some((t) => t.code === 'CALMDEF')).toBe(true);
    expect(catalog.recipes.length).toBeGreaterThanOrEqual(2);
    // Statuses the Tasks API accepts but calmcp used to omit — CIPUSREV occurs on real projects.
    const statuses = catalog.codeLists.taskStatuses.map((s) => s.code);
    for (const code of ['CIPUSREV', 'CIPTKREV', 'CIPRIOPEN', 'CIPRIINP', 'CIPRIDONE']) {
      expect(statuses).toContain(code);
    }
    expect(catalog.codeLists.taskSubStatuses.map((s) => s.code)).toContain('DFC_RETEST_REQ');
  });

  it('focuses on recipes when topic=recipes', () => {
    const result = parse(handleCalmResources({ topic: 'recipes' })) as { recipes: unknown[] };
    expect(result.recipes.length).toBeGreaterThanOrEqual(2);
  });

  it('focuses on a single resource when given its name', () => {
    const result = parse(handleCalmResources({ topic: 'tasks' })) as {
      required: string[];
      countMethod: string;
    };
    expect(result.required).toContain('project_id');
    expect(result.countMethod).toContain('pages');
  });

  it('steers counting questions away from listing', () => {
    const catalog = parse(handleCalmResources({})) as { countingHint: string };
    expect(catalog.countingHint).toContain('count_only');
    expect(catalog.countingHint).toContain('group_by');

    const recipes = parse(handleCalmResources({ topic: 'recipes' })) as {
      recipes: { question: string }[];
      countingHint: string;
    };
    expect(recipes.recipes.some((r) => /how many/i.test(r.question))).toBe(true);
    expect(recipes.countingHint).toContain('count_only');
  });

  it('does not advertise sorting for analytics, which the service ignores', () => {
    const provider = parse(handleCalmResources({ topic: 'Tasks' })) as { supportsOrderby: boolean };
    expect(provider.supportsOrderby).toBe(false);
    // The recipe must not tell a caller to sort through analytics.
    const recipes = parse(handleCalmResources({ topic: 'recipes' })) as {
      recipes: { question: string; steps: string[] }[];
    };
    const sorted = recipes.recipes.find((r) => /ordered by priority/i.test(r.question));
    expect(sorted?.steps.join(' ')).toContain('calm_list');
    expect(sorted?.steps.join(' ')).toContain('does not sort');
  });

  it('describes an analytics provider with its filterable dimensions and measures', () => {
    const provider = parse(handleCalmResources({ topic: 'Tasks' })) as {
      filterable: string[];
      measures: string[];
      notes: string[];
      countExample: string;
    };
    // `typeID` is what the service actually honours, whatever the spec marks; getting this
    // backwards returns unfiltered rows that look like a filtered answer.
    expect(provider.filterable).toContain('typeID');
    expect(provider.notes.join(' ')).toContain('NOT by `type`');
    expect(provider.measures).toContain('counter');
    expect(provider.notes.join(' ')).toContain('typeID');
    expect(provider.countExample).toContain('count_only');
  });

  it('admits when a provider has no transcribed field list rather than inventing one', () => {
    const provider = parse(handleCalmResources({ topic: 'ConfigurationItems' })) as {
      fieldsUnknown?: string;
      filterable?: string[];
    };
    expect(provider.filterable).toBeUndefined();
    expect(provider.fieldsUnknown).toContain('group_by');
  });

  it('marks a field list taken from the spec alone, and keeps it out of the full catalog', () => {
    const jobs = parse(handleCalmResources({ topic: 'Jobs' })) as {
      filterable?: string[];
      measures?: string[];
      notes?: string[];
    };
    expect(jobs.filterable).toContain('jobId');
    expect(jobs.measures).toContain('aborted');
    expect(jobs.notes?.[0]).toContain('no filter of this provider has been checked');

    const full = parse(handleCalmResources({})) as {
      analyticsProviderFields: Record<string, unknown>;
    };
    expect(Object.keys(full.analyticsProviderFields)).toEqual(
      expect.arrayContaining(['Tasks', 'Defects', 'Metrics', 'StatusEvents']),
    );
    expect(full.analyticsProviderFields.Jobs).toBeUndefined();
  });

  it('names the refused filters in the full catalog and explains them under the topic', () => {
    const full = parse(handleCalmResources({})) as {
      analyticsProviderFields: Record<
        string,
        { refusedFilters?: string[]; ignoredFilters?: unknown }
      >;
    };
    expect(full.analyticsProviderFields.Tasks?.refusedFilters).toEqual(
      expect.arrayContaining(['type', 'priority', 'timeboxName', 'phase']),
    );
    expect(full.analyticsProviderFields.Tasks?.ignoredFilters).toBeUndefined();

    const tasks = parse(handleCalmResources({ topic: 'Tasks' })) as {
      ignoredFilters: Record<string, string>;
      unmatchedFilters: Record<string, string>;
    };
    expect(tasks.ignoredFilters.type).toContain('typeID');
    expect(tasks.unmatchedFilters.phase).toContain('group_by');
  });

  it('keeps the full catalog inside the response budget', () => {
    const text = textOf(handleCalmResources({}));
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThan(responseBudget());
  });

  it('lists the parameters a REST resource reads, so a caller never guesses at a filter', () => {
    const resource = parse(handleCalmResources({ topic: 'solution_processes' })) as {
      parameters: string[];
      supportsFilter: boolean;
      supportsOrderby: boolean;
    };
    expect(resource.parameters).toContain('top');
    expect(resource.supportsFilter).toBe(false);
    expect(resource.supportsOrderby).toBe(true);

    const odata = parse(handleCalmResources({ topic: 'features' })) as {
      parameters: string[];
      supportsFilter: boolean;
    };
    expect(odata.supportsFilter).toBe(true);
    expect(odata.parameters).not.toContain('project_id');
  });
});

describe('parameters a resource does not read', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    // A leftover interceptor is a request the code stopped making.
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  it('rejects a filter on a REST resource and names what it reads', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'solution_processes',
      filter: "startswith(name,'X')",
    });
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text).toContain('does not read: filter');
    expect(text).toContain('orderby');
  });

  it('rejects before counting, so a count is never taken over the unfiltered set', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'solution_processes',
      filter: "status eq 'ACTIVE'",
      count_only: true,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('filter');
  });

  it('rejects a REST parameter on an OData resource', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'features',
      project_id: 'p1',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('project_id');
  });

  it('still forwards the system options a process service reads', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: '/api/calm-processauthoring/v1/solutionProcesses?$top=5&$orderby=name%20asc',
      })
      .reply(200, { value: [{ id: 'a' }] });

    const result = await handleCalmList(makeClients(), {
      resource: 'solution_processes',
      top: 5,
      orderby: 'name asc',
    });
    expect(result.isError).toBeUndefined();
    expect(parse(result)).toEqual({ value: [{ id: 'a' }] });
  });

  it('rejects expand on a REST entity in calm_get', async () => {
    const result = await handleCalmGet(makeClients(), {
      resource: 'solution_process',
      id: 'a',
      expand: 'activities',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('expand');
  });
});

describe('calm_list with project_name', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    // A leftover interceptor is a request the code stopped making.
    agent.assertNoPendingInterceptors();
    await agent.close();
  });

  const projects = [
    { id: 'p1', name: 'S4 Transformation' },
    { id: 'p2', name: 'Sandbox' },
  ];
  const projectList = () =>
    agent.get(ORIGIN).intercept({ path: '/api/calm-projects/v1/projects' }).reply(200, projects);

  it('resolves the name and queries that project', async () => {
    projectList();
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-tasks/v1/tasks?projectId=p1&type=CALMDEF&limit=500' })
      .reply(200, [{ id: 't1', title: 'Defect' }]);
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_name: 's4 transformation',
      task_type: 'CALMDEF',
    });
    expect(result.isError).toBeFalsy();
    expect(parse(result)).toEqual([{ id: 't1', title: 'Defect' }]);
  });

  it('counts by name, and says which project it resolved to', async () => {
    projectList();
    agent
      .get(ORIGIN)
      .intercept({
        path: (path) =>
          path.startsWith('/api/calm-tasks/v1/tasks?') && path.includes('projectId=p2'),
      })
      .reply(200, [{ id: 't1' }, { id: 't2' }]);
    const body = parse(
      await handleCalmList(makeClients(), {
        resource: 'tasks',
        project_name: 'Sandbox',
        count_only: true,
      }),
    ) as { total: number; subject: Record<string, string> };
    expect(body.total).toBe(2);
    expect(body.subject).toMatchObject({ project_name: 'Sandbox', project_id: 'p2' });
  });

  it('refuses an unknown name before querying any tasks', async () => {
    projectList();
    // No tasks intercept: a tasks request would fail the call as NETWORK instead.
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_name: 'S4',
    });
    expect(JSON.parse(textOf(result))).toMatchObject({ error: 'INVALID_ARGUMENT' });
    expect(textOf(result)).toContain("Did you mean: 'S4 Transformation'");
  });

  it('refuses project_name together with project_id', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      project_name: 'Sandbox',
    });
    expect(textOf(result)).toContain('either project_id or project_name');
  });

  it('refuses project_name on a resource that takes no project, naming those that do', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'features',
      project_name: 'Sandbox',
    });
    expect(textOf(result)).toContain("Resource 'features' takes no project");
    expect(textOf(result)).toContain('tasks');
  });
});
