import { MockAgent, setGlobalDispatcher } from 'undici';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleCalmAnalytics } from '../../src/tools/calmAnalytics.js';
import { handleCalmList } from '../../src/tools/calmList.js';
import { makeClients, ORIGIN, parse, textOf } from './helpers.js';

const ANALYTICS = '/api/calm-analytics/v1/odata/v4/analytics';
const TASKS = '/api/calm-tasks/v1/tasks';
const SOLUTION_PROCESSES = '/api/calm-processauthoring/v1/solutionProcesses';

/** The `$filter` calmcp pins onto an analytics count, percent-encoded as it goes on the wire. */
const PINNED = encodeURIComponent("period eq 'C1D' and resolution eq 'D'");

interface CountBody {
  total: number;
  unit?: string;
  filterVerified?: false;
  complete: boolean;
  method: string;
  filter?: string;
  pagesFetched?: number;
  groupBy?: string[];
  groups?: { value?: string; count: number }[];
  otherCount?: number;
  note?: string;
  subject: Record<string, string>;
}

/** Build `n` task records, cycling the status so a group-by has something to tally. */
function tasks(n: number, offset = 0): Record<string, unknown>[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `t${offset + i}`,
    status: (offset + i) % 2 === 0 ? 'CIPUSOPEN' : 'CIPUSCLOSE',
  }));
}

describe('counting via calm_analytics', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    await agent.close();
  });

  it('counts distinct entities, not rows, for a grand total', async () => {
    // An analytics row is one dimension combination, not one record, so $count over the identity
    // is the only figure that answers "how many are there?".
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@count': 428, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Tasks', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(428);
    expect(body.unit).toBe('entities');
    expect(body.method).toBe('analytics-distinct');
    expect(body.complete).toBe(true);
  });

  it('sends no resolution to ConfigurationItems, which has none', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: (path) =>
          path.startsWith(`${ANALYTICS}/ConfigurationItems?`) &&
          new URLSearchParams(path.split('?')[1]).get('$filter') === "period eq 'C1D'",
      })
      .reply(200, { value: [{ sciId: 'a' }, { sciId: 'b' }, { sciId: 'c' }] })
      // No count annotation at $top=0 or $top=1, so calmcp pages: three requests.
      .times(3);

    const result = await handleCalmAnalytics(makeClients(), {
      provider: 'ConfigurationItems',
      count_only: true,
    });
    expect(result.isError).toBeFalsy();
    expect(parse(result)).toMatchObject({ total: 3, unit: 'rows' });
  });

  it('coerces a string count annotation to a number', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@count': '428', value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Tasks', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(428);
  });

  it('accepts the @odata.count spelling as well', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@odata.count': 12, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Tasks', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(12);
  });

  it('lets the service aggregate a breakdown, one row per group', async () => {
    // $select of dimensions plus the measure makes the service pre-aggregate: no paging, and the
    // counts are entity counts rather than row counts.
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=typeID%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, {
        value: [
          { typeID: 'CALMST', counter: 1356 },
          { typeID: 'CALMTASK', counter: 905 },
          { typeID: 'CALMTMPL', counter: 21 },
          { typeID: 'CALMUS', counter: 428 },
        ],
      });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Tasks', group_by: 'typeID' }),
    ) as CountBody;
    expect(body.method).toBe('analytics-measure');
    expect(body.unit).toBe('entities');
    expect(body.total).toBe(2710);
    expect(body.groups?.[0]).toEqual({ value: 'CALMST', count: 1356 });
    expect(body.groups?.find((g) => g.value === 'CALMUS')?.count).toBe(428);
  });

  it('groups by several dimensions at once', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=typeID%2CstatusText%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, {
        value: [
          { typeID: 'CALMUS', statusText: 'Done', counter: 168 },
          { typeID: 'CALMUS', statusText: 'Open', counter: 75 },
        ],
      });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        group_by: 'typeID,statusText',
      }),
    ) as CountBody;
    expect(body.total).toBe(243);
    expect(body.groups?.[0]).toEqual({
      values: { typeID: 'CALMUS', statusText: 'Done' },
      count: 168,
    });
  });

  it('rejects a group_by field the service dropped from $select', async () => {
    // Seen on a tenant: `$select=taskId,counter` (the field is `taskID`) answers 200 with one
    // `{ counter: 1 }` row per task. Tallied, that is dozens of "(none)" groups.
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskId%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, { value: [{ counter: 1 }, { counter: 1 }, { counter: 1 }] });

    const result = await handleCalmAnalytics(makeClients(), {
      provider: 'Tasks',
      group_by: 'taskId',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Unknown field(s) in 'group_by': taskId");
    expect(textOf(result)).toContain("did you mean 'taskID'");
  });

  it('keeps a group_by field whose value is null on every row', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Defects?$filter=${PINNED}&$select=testcaseId%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, { value: [{ testcaseId: null, counter: 11 }] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Defects', group_by: 'testcaseId' }),
    ) as CountBody;
    expect(body.total).toBe(11);
    expect(body.groups).toEqual([{ value: '(none)', count: 11 }]);
  });

  it('withholds rows when the service dropped a select field', async () => {
    // Seen on a tenant: `$select=taskId,name` comes back as `Tasks(name)`, one row per name.
    agent
      .get(ORIGIN)
      .intercept({ path: `${ANALYTICS}/Tasks?$select=taskId%2Cname&$top=2` })
      .reply(200, {
        '@context': '$metadata#Tasks(name)',
        value: [
          { name: 'A', counter: 1 },
          { name: 'B', counter: 1 },
        ],
      });

    const result = await handleCalmAnalytics(makeClients(), {
      provider: 'Tasks',
      select: 'taskId,name',
      top: 2,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Unknown field(s) in 'select': taskId");
    expect(textOf(result)).toContain("did you mean 'taskID'");
    expect(textOf(result)).not.toContain('"value"');
  });

  it('notices a dropped select field in an empty answer by its context', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${ANALYTICS}/Jobs?$select=jobName%2Cnope` })
      .reply(200, { '@context': '$metadata#Jobs(jobName)', value: [] });

    const result = await handleCalmAnalytics(makeClients(), {
      provider: 'Jobs',
      select: 'jobName,nope',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("Unknown field(s) in 'select': nope");
  });

  it('returns rows whose select the service honoured, nulls included', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${ANALYTICS}/Metrics?$select=date%2Chour%2CvalueMax` })
      .reply(200, {
        '@context': '$metadata#Metrics(date,hour,valueMax)',
        value: [{ date: '2026-12-12', hour: null, valueMax: 7 }],
      });

    const result = await handleCalmAnalytics(makeClients(), {
      provider: 'Metrics',
      select: 'date,hour,valueMax',
    });
    expect(result.isError).toBeFalsy();
    expect((parse(result) as { value: unknown[] }).value).toHaveLength(1);
  });

  it('adds up rows a provider did not aggregate', async () => {
    // Seen on a tenant: Features answers `$select=status,counter` with one row per feature.
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Features?$filter=${PINNED}&$select=status%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, {
        value: [
          { status: 'CREATED', counter: 1 },
          { status: 'IN_REALIZATION', counter: 1 },
          { status: 'CREATED', counter: 1 },
          { status: 'CREATED', counter: 1 },
        ],
      });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Features', group_by: 'status' }),
    ) as CountBody;
    expect(body.total).toBe(4);
    expect(body.groups).toEqual([
      { value: 'CREATED', count: 3 },
      { value: 'IN_REALIZATION', count: 1 },
    ]);
  });

  it('flags a breakdown the service may have produced by ignoring the filter', async () => {
    const filtered = "(team eq 'Team A') and period eq 'C1D' and resolution eq 'D'";
    const pool = agent.get(ORIGIN);
    pool
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${encodeURIComponent(filtered)}&$select=status%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, {
        value: [
          { status: 'CIPTKOPEN', counter: 60 },
          { status: 'CIPTKINP', counter: 3 },
        ],
      });
    pool
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@count': 63, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        filter: "team eq 'Team A'",
        group_by: 'status',
      }),
    ) as CountBody;
    expect(body.total).toBe(63);
    expect(body.filterVerified).toBe(false);
    expect(body.note).toContain('ignored your filter');
  });

  it('does not flag an empty count of an empty provider', async () => {
    const filtered = "(jobType eq 'X') and period eq 'C1D' and resolution eq 'D'";
    const pool = agent.get(ORIGIN);
    pool
      .intercept({
        path: `${ANALYTICS}/Jobs?$filter=${encodeURIComponent(filtered)}&$top=0&$count=true`,
      })
      .reply(200, { '@count': 0, value: [] });
    pool
      .intercept({ path: `${ANALYTICS}/Jobs?$filter=${PINNED}&$top=0&$count=true` })
      .reply(200, { '@count': 0, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Jobs',
        filter: "jobType eq 'X'",
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(0);
    expect(body.filterVerified).toBeUndefined();
  });

  it('labels the count as rows when the provider has nothing catalogued', async () => {
    // Jobs has no identity or measure recorded, so calmcp must not pass data points off as records.
    agent
      .get(ORIGIN)
      .intercept({ path: `${ANALYTICS}/Jobs?$filter=${PINNED}&$top=0&$count=true` })
      .reply(200, { '@count': 2, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Jobs', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(2);
    // One request for the number, not a walk over every row.
    expect(body.method).toBe('odata-count');
    expect(body.unit).toBe('rows');
    // "How many jobs?" answered for today alone must say so.
    expect(body.note).toContain('current day only');
    expect(body.note).toContain('not records');
    // calm_list has no resource for most analytics providers, so pointing there misleads.
    expect(body.note).not.toContain('calm_list');
  });

  it('pins the time window, echoes it, and labels the snapshot', async () => {
    const pool = agent.get(ORIGIN);
    pool
      .intercept({
        path:
          `${ANALYTICS}/Tasks?$filter=` +
          `${encodeURIComponent("(typeID eq 'CALMUS') and period eq 'C1D' and resolution eq 'D'")}` +
          '&$select=taskGUID&$top=0&$count=true',
      })
      .reply(200, { '@count': 428, value: [] });
    // The unfiltered baseline differs, so the filter was applied and nothing is flagged.
    pool
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@count': 2710, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        filter: "typeID eq 'CALMUS'",
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(428);
    expect(body.filter).toBe("(typeID eq 'CALMUS') and period eq 'C1D' and resolution eq 'D'");
    expect(body.note).toContain('daily snapshot');
    expect(body.filterVerified).toBeUndefined();
  });

  it('flags a count the service may have produced by ignoring the filter', async () => {
    const pool = agent.get(ORIGIN);
    pool
      .intercept({
        path:
          `${ANALYTICS}/Tasks?$filter=` +
          `${encodeURIComponent("(team eq 'Team A') and period eq 'C1D' and resolution eq 'D'")}` +
          '&$select=taskGUID&$top=0&$count=true',
      })
      .reply(200, { '@count': 2710, value: [] });
    pool
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@count': 2710, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        filter: "team eq 'Team A'",
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(2710);
    expect(body.filterVerified).toBe(false);
    expect(body.note).toContain('ignored your filter');
  });

  it('does not spend a baseline request when there is no filter to verify', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${PINNED}&$select=taskGUID&$top=0&$count=true`,
      })
      .reply(200, { '@count': 2710, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Tasks', count_only: true }),
    ) as CountBody;
    expect(body.filterVerified).toBeUndefined();
  });

  it('lets a caller-supplied window win over the counting default', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path:
          `${ANALYTICS}/Metrics?$filter=${encodeURIComponent("period eq 'L4W' and resolution eq 'W'")}` +
          '&$top=0&$count=true',
      })
      .reply(200, { '@count': 4, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Metrics',
        count_only: true,
        period: 'L4W',
        resolution: 'W',
      }),
    ) as CountBody;
    expect(body.filter).toBe("period eq 'L4W' and resolution eq 'W'");
  });

  // A snapshot provider repeats every record in every bucket: 441 for 63 tasks over L1W on a
  // tenant. Nothing is intercepted, so each refusal happens before any request.
  it.each([
    [{ count_only: true, period: 'L1W' }],
    [{ count_only: true, period: 'L4W', resolution: 'M' }],
    [{ group_by: 'typeID', period: 'L1W' }],
    [{ count_only: true, filter: "typeID eq 'CALMUS' and period eq 'L1W'" }],
  ])('refuses to count a snapshot provider over several buckets: %j', async (extra) => {
    const result = await handleCalmAnalytics(makeClients(), { provider: 'Tasks', ...extra });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('once per day or bucket');
  });

  it('counts a snapshot provider per bucket when grouped by a time dimension', async () => {
    const window = encodeURIComponent("period eq 'L1W' and resolution eq 'D'");
    agent
      .get(ORIGIN)
      .intercept({
        path: `${ANALYTICS}/Tasks?$filter=${window}&$select=date%2Ccounter&$top=500&$skip=0`,
      })
      .reply(200, {
        value: [
          { date: '2026-12-11', counter: 63 },
          { date: '2026-12-12', counter: 63 },
        ],
      });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        group_by: 'date',
        period: 'L1W',
      }),
    ) as CountBody;
    expect(body.groups).toHaveLength(2);
    expect(body.note).toContain('not a number of records');
  });

  it('still counts one day of a snapshot provider', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path:
          `${ANALYTICS}/Tasks?$filter=${encodeURIComponent("period eq 'L1D' and resolution eq 'D'")}` +
          '&$select=taskGUID&$top=0&$count=true',
      })
      .reply(200, { '@count': 63, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        count_only: true,
        period: 'L1D',
      }),
    ) as CountBody;
    expect(body.total).toBe(63);
  });

  // What the service makes of these was checked on a tenant; see analyticsFilter.ts. Nothing is
  // intercepted, so each refusal happens before any request, on the list and the count path.
  it.each([
    ["status ne 'CIPTKOPEN'", 'evaluated like `status eq`'],
    ["status gt 'A'", 'evaluated like `status eq`'],
    ['storyPoints le 5', 'evaluated like `storyPoints eq`'],
    ["not (status eq 'CIPTKOPEN')", '`not` is ignored'],
    ["status in ('A','B')", '`in` is dropped'],
    ["contains(role,'Expert')", 'function such as contains()'],
    ["startswith(status,'CIPUS') and typeID eq 'CALMUS'", 'function such as startswith()'],
    ['status eq null', 'eq null` is dropped'],
    ["status eq 'A' or typeID eq 'B'", '`or` between different fields'],
    ["status eq 'A' or status eq 'B' and typeID eq 'C'", '`or` between different fields'],
    ["status eq 'A' and status eq 'B'", 'two `and` clauses on status'],
    ["(status eq 'A' or status eq 'B') and STATUS eq 'C'", 'two `and` clauses on status'],
    ["status eq 'A' and (typeID eq 'B'", 'parenthesis is not closed'],
    ["status eq 'A' typeID eq 'B'", 'could not read it'],
    ['status = 1', 'could not read it'],
  ])('refuses a filter the service would answer differently: %s', async (filter, reason) => {
    for (const extra of [{ count_only: true }, { top: 5 }, { group_by: 'role' }]) {
      const result = await handleCalmAnalytics(makeClients(), {
        provider: 'Tasks',
        filter,
        ...extra,
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(reason);
    }
  });

  it.each([
    "status eq 'A'",
    "status eq 'it''s (not) ne' and typeID eq 'CALMUS'",
    "(status eq 'A' or status eq 'B') and typeID eq 'C' and period eq 'L1D'",
    "status eq 'A' or status eq 'B' or status eq 'C'",
    "((project eq 11111111-2222-3333-4444-555555555555) and role eq 'R')",
    'storyPoints eq 5 and overdue eq true',
    "metricId eq 'e21c12bd-a23a-3845-bbd0-7fa59f80bb2f' and serviceId eq 's'",
  ])('passes a filter the service answers as written: %s', async (filter) => {
    agent
      .get(ORIGIN)
      .intercept({ path: (path) => path.startsWith(`${ANALYTICS}/Tasks?`) })
      .reply(200, { value: [{ taskGUID: 'a' }] });

    const result = await handleCalmAnalytics(makeClients(), { provider: 'Tasks', filter, top: 1 });
    expect(result.isError).toBeFalsy();
  });

  it('leaves the window alone for a plain (non-counting) query', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${ANALYTICS}/Tasks?$top=2` })
      .reply(200, { value: [{ id: 'a' }, { id: 'b' }] });

    const result = await handleCalmAnalytics(makeClients(), { provider: 'Tasks', top: 2 });
    expect((parse(result) as { value: unknown[] }).value).toHaveLength(2);
  });

  it('passes count through alongside the records', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${ANALYTICS}/Tasks?$top=1&$count=true` })
      .reply(200, { '@count': 9, value: [{ id: 'a' }] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), { provider: 'Tasks', top: 1, with_count: true }),
    ) as Record<string, unknown>;
    expect(body['@count']).toBe(9);
  });

  // Net connect is disabled and nothing is intercepted: any request would fail the call with a
  // different error, so these prove the refusal happens before anything is sent.
  it.each([
    ['Metrics', "metricName eq 'ABAP.ShortDumps.Today'", 'metricId'],
    ['Metrics', "contains(metricName,'Dumps')", 'metricId'],
    ['Metrics', "serviceName eq 'S1'", 'serviceId'],
    ['Tasks', "type eq 'User Story'", 'typeID'],
    // The service ignores the case of a field name in $filter, so the refusal must too.
    ['Tasks', "Type eq 'User Story'", 'typeID'],
    ['Metrics', "METRICNAME eq 'x'", 'metricId'],
    ['StatusEvents', "eventDescription eq 'x'", 'eventType'],
    // Dropped on a tenant although the catalogue once called them filterable or left them open.
    ['Tasks', "priority eq 'High'", "group_by:'priority'"],
    ['Tasks', "timeboxName eq 'Sprint 1'", 'timebox_name'],
    ['Defects', "name eq 'x'", 'defectId'],
    ['Requirements', "statusText eq 'Created'", 'status'],
    // Applied, but not to the values the rows show: the answer would be an empty one.
    ['Tasks', "phase eq 'Prepare'", "group_by:'phase'"],
    ['Tasks', "tag eq 'ECF'", "group_by:'tag'"],
  ])('refuses a %s filter the service drops: %s', async (provider, filter, instead) => {
    for (const extra of [{ count_only: true }, { top: 5 }, {}]) {
      const result = await handleCalmAnalytics(makeClients(), {
        provider: provider as 'Metrics',
        filter,
        ...extra,
      });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toContain(instead);
    }
  });

  it('does not mistake a longer field or a quoted value for a dropped filter', async () => {
    const pool = agent.get(ORIGIN);
    const filter = "typeID eq 'CALMUS' and team eq 'type'";
    pool
      .intercept({ path: `${ANALYTICS}/Tasks?$filter=${encodeURIComponent(filter)}&$top=1` })
      .reply(200, { value: [{ id: 'a' }] });

    const result = await handleCalmAnalytics(makeClients(), { provider: 'Tasks', filter, top: 1 });
    expect(result.isError).toBeFalsy();
  });

  it('flags a dropped filter when counting rows of a provider without identity', async () => {
    const window = "period eq 'L7D' and resolution eq 'D'";
    const filtered = `(metricLabel eq 'L1') and ${window}`;
    const pool = agent.get(ORIGIN);
    pool
      .intercept({
        path: `${ANALYTICS}/Metrics?$filter=${encodeURIComponent(filtered)}&$top=0&$count=true`,
      })
      .reply(200, { '@count': 3, value: [] });
    pool
      .intercept({
        path: `${ANALYTICS}/Metrics?$filter=${encodeURIComponent(window)}&$top=0&$count=true`,
      })
      .reply(200, { '@count': 3, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Metrics',
        filter: "metricLabel eq 'L1'",
        period: 'L7D',
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(3);
    expect(body.unit).toBe('rows');
    expect(body.filterVerified).toBe(false);
    expect(body.note).toContain('ignored your filter');
    expect(body.note).not.toContain('calm_list');
    // The caller chose the window, so there is nothing to warn about.
    expect(body.note).not.toContain('current day only');
  });

  it('does not flag a row count that differs from the unfiltered one', async () => {
    const window = "period eq 'L7D' and resolution eq 'D'";
    const filtered = `(metricId eq 'm1') and ${window}`;
    const pool = agent.get(ORIGIN);
    pool
      .intercept({
        path: `${ANALYTICS}/Metrics?$filter=${encodeURIComponent(filtered)}&$top=0&$count=true`,
      })
      .reply(200, { '@count': 1, value: [] });
    pool
      .intercept({
        path: `${ANALYTICS}/Metrics?$filter=${encodeURIComponent(window)}&$top=0&$count=true`,
      })
      .reply(200, { '@count': 409, value: [] });

    const body = parse(
      await handleCalmAnalytics(makeClients(), {
        provider: 'Metrics',
        filter: "metricId eq 'm1'",
        period: 'L7D',
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(1);
    expect(body.filterVerified).toBeUndefined();
  });
});

describe('counting via calm_list', () => {
  let agent: MockAgent;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    setGlobalDispatcher(agent);
  });
  afterEach(async () => {
    await agent.close();
  });

  it('counts a REST resource across pages and keeps only the total', async () => {
    const pool = agent.get(ORIGIN);
    pool
      .intercept({ path: `${TASKS}?projectId=p1&type=CALMUS&offset=0&limit=500` })
      .reply(200, tasks(500));
    pool
      .intercept({ path: `${TASKS}?projectId=p1&type=CALMUS&offset=500&limit=500` })
      .reply(200, tasks(12, 500));

    const body = parse(
      await handleCalmList(makeClients(), {
        resource: 'tasks',
        project_id: 'p1',
        task_type: 'CALMUS',
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(512);
    expect(body.complete).toBe(true);
    expect(body.pagesFetched).toBe(2);
    expect(body.method).toBe('client-paging');
    expect(body.subject).toEqual({ resource: 'tasks', project_id: 'p1', task_type: 'CALMUS' });
    expect(body.groups).toBeUndefined();
  });

  it('groups a REST resource, and the groups sum to the total', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` })
      .reply(200, tasks(7));

    const body = parse(
      await handleCalmList(makeClients(), {
        resource: 'tasks',
        project_id: 'p1',
        group_by: 'status',
      }),
    ) as CountBody;
    expect(body.total).toBe(7);
    const summed = (body.groups ?? []).reduce((sum, g) => sum + g.count, 0);
    expect(summed).toBe(7);
  });

  it('says so when the page cap stops the walk short', async () => {
    const pool = agent.get(ORIGIN);
    for (let page = 0; page < 40; page += 1) {
      pool
        .intercept({ path: `${TASKS}?projectId=p1&offset=${page * 500}&limit=500` })
        .reply(200, tasks(500, page * 500));
    }

    const body = parse(
      await handleCalmList(makeClients(), {
        resource: 'tasks',
        project_id: 'p1',
        count_only: true,
      }),
    ) as CountBody;
    expect(body.total).toBe(20000);
    expect(body.complete).toBe(false);
    expect(body.note).toContain('higher');
  });

  it('stops at the time budget with what it counted, and says why', async () => {
    // The clock jumps past the 40 s budget while the first page is answered; a second page would
    // find no interceptor and fail the call as NETWORK.
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    agent
      .get(ORIGIN)
      .intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` })
      .reply(() => {
        now += 50_000;
        return { statusCode: 200, data: tasks(500) };
      });
    try {
      const body = parse(
        await handleCalmList(makeClients(), {
          resource: 'tasks',
          project_id: 'p1',
          count_only: true,
        }),
      ) as CountBody & { stoppedBy?: string };
      expect(body).toMatchObject({
        total: 500,
        complete: false,
        stoppedBy: 'time',
        pagesFetched: 1,
      });
      expect(body.note).toContain('Stopped after 40 s');
    } finally {
      clock.mockRestore();
    }
  });

  it('reads on after a full page that holds a null entry', async () => {
    const pool = agent.get(ORIGIN);
    pool
      .intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` })
      .reply(200, [...tasks(499), null]);
    pool.intercept({ path: `${TASKS}?projectId=p1&offset=500&limit=500` }).reply(200, tasks(3));
    const body = parse(
      await handleCalmList(makeClients(), {
        resource: 'tasks',
        project_id: 'p1',
        count_only: true,
      }),
    ) as CountBody;
    expect(body).toMatchObject({ total: 502, complete: true });
  });

  it('cuts off a page still in flight when the time budget runs out', async () => {
    // The first page leaves 20 ms of the budget; the second takes 2 s to answer. Without a cut-off
    // the count would wait for it (and in production for its full timeout and a retry).
    let now = 1_000_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` }).reply(() => {
      now += 39_980;
      return { statusCode: 200, data: tasks(500) };
    });
    pool
      .intercept({ path: `${TASKS}?projectId=p1&offset=500&limit=500` })
      .reply(200, tasks(500))
      .delay(2000);
    const started = performance.now();
    try {
      const body = parse(
        await handleCalmList(makeClients(), {
          resource: 'tasks',
          project_id: 'p1',
          count_only: true,
        }),
      ) as CountBody & { stoppedBy?: string };
      expect(body).toMatchObject({ total: 500, complete: false, stoppedBy: 'time' });
      expect(performance.now() - started).toBeLessThan(1500);
    } finally {
      clock.mockRestore();
    }
  });

  it('counts a SCIM resource that lists its records under Resources', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-landscape/v1/scim/v2/Groups?startIndex=1&count=500' })
      .reply(200, { totalResults: 2, Resources: [{ id: 'g1' }, { id: 'g2' }] });
    const body = parse(
      await handleCalmList(makeClients(), {
        resource: 'landscape_access_control_lists',
        count_only: true,
      }),
    ) as CountBody;
    expect(body).toMatchObject({ total: 2, complete: true });
  });

  it('refuses a page that is no list, instead of counting it as one record', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` })
      .reply(200, { items: tasks(3), total: 3 });
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      count_only: true,
    });
    expect(parse(result)).toMatchObject({ error: 'UPSTREAM_ERROR', retryable: false });
  });

  it('counts a REST resource that wraps its records in an OData envelope', async () => {
    // Process authoring/management answer `{ value: [...] }` rather than a bare array. Reading
    // only the array shape walked zero records and reported a total of 0 for a full collection.
    agent
      .get(ORIGIN)
      .intercept({ path: `${SOLUTION_PROCESSES}?$top=500&$skip=0` })
      .reply(200, { value: tasks(7) });

    const body = parse(
      await handleCalmList(makeClients(), { resource: 'solution_processes', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(7);
    expect(body.complete).toBe(true);
  });

  it('pages a process service with $top/$skip, not limit/offset', async () => {
    // These services read the OData system options. Driving them with limit/offset left every page
    // on one URL, so the walk stopped after the first response and reported the service's default
    // page size (100) as a complete total.
    const pool = agent.get(ORIGIN);
    pool
      .intercept({ path: `${SOLUTION_PROCESSES}?$top=500&$skip=0` })
      .reply(200, { value: tasks(500) });
    pool
      .intercept({ path: `${SOLUTION_PROCESSES}?$top=500&$skip=500` })
      .reply(200, { value: tasks(384, 500) });

    const body = parse(
      await handleCalmList(makeClients(), { resource: 'solution_processes', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(884);
    expect(body.pagesFetched).toBe(2);
    expect(body.complete).toBe(true);
  });

  it('groups a process service across every page', async () => {
    const pool = agent.get(ORIGIN);
    pool
      .intercept({ path: `${SOLUTION_PROCESSES}?$top=500&$skip=0` })
      .reply(200, { value: tasks(500) });
    pool
      .intercept({ path: `${SOLUTION_PROCESSES}?$top=500&$skip=500` })
      .reply(200, { value: tasks(384, 500) });

    const body = parse(
      await handleCalmList(makeClients(), { resource: 'solution_processes', group_by: 'status' }),
    ) as CountBody;
    expect(body.total).toBe(884);
    expect((body.groups ?? []).reduce((sum, g) => sum + g.count, 0)).toBe(884);
  });

  it('counts an OData resource with a single server-side request', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: '/api/calm-features/v1/Features?$top=0&$count=true' })
      .reply(200, { '@count': 57, value: [] });

    const body = parse(
      await handleCalmList(makeClients(), { resource: 'features', count_only: true }),
    ) as CountBody;
    expect(body.total).toBe(57);
    expect(body.method).toBe('odata-count');
  });

  it('selects only the grouped fields of an OData resource', async () => {
    agent
      .get(ORIGIN)
      .intercept({
        path: (path) =>
          path.startsWith('/api/calm-features/v1/Features?') &&
          new URLSearchParams(path.split('?')[1]).get('$select') === 'statusCode',
      })
      .reply(200, { value: [{ statusCode: 'CREATED' }, { statusCode: 'CREATED' }] });
    const body = parse(
      await handleCalmList(makeClients(), { resource: 'features', group_by: 'statusCode' }),
    ) as CountBody;
    expect(body).toMatchObject({ total: 2, groups: [{ value: 'CREATED', count: 2 }] });
  });

  it('names the group_by field an OData service refused', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: (path) => path.startsWith('/api/calm-features/v1/Features?') })
      .reply(400, { error: { message: "The property 'nope' is not defined in type 'Features'." } });
    const result = await handleCalmList(makeClients(), { resource: 'features', group_by: 'nope' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("group_by 'nope'");
  });

  it('rejects an unknown group_by field, naming the ones that exist', async () => {
    agent
      .get(ORIGIN)
      .intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` })
      .reply(200, tasks(3));

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      group_by: 'nope',
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('status');
  });

  it('rejects with_count on a REST resource and points at count_only', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      with_count: true,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('count_only');
  });

  it('rejects fields combined with a count, since a count returns no records', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      count_only: true,
      fields: 'displayId',
    });
    expect(result.isError).toBe(true);
  });

  it('rejects a timebox filter combined with a count', async () => {
    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      timebox_name: 'Sprint 5',
      count_only: true,
    });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('group_by');
  });

  it('still enforces required params before counting', async () => {
    const result = await handleCalmList(makeClients(), { resource: 'tasks', count_only: true });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('project_id');
  });

  it('keeps a counting result tiny even for a very large collection', async () => {
    const pool = agent.get(ORIGIN);
    pool.intercept({ path: `${TASKS}?projectId=p1&offset=0&limit=500` }).reply(200, tasks(500));
    pool
      .intercept({ path: `${TASKS}?projectId=p1&offset=500&limit=500` })
      .reply(200, tasks(1, 500));

    const result = await handleCalmList(makeClients(), {
      resource: 'tasks',
      project_id: 'p1',
      group_by: 'status',
    });
    expect(Buffer.byteLength(textOf(result), 'utf8')).toBeLessThan(4096);
  });
});
