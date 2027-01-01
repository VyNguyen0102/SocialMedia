import type { Account } from '../../shared/accounts/types';
import type { Fetch } from '../../shared/collect/fetch';
import type { Post, PostTarget } from '../../shared/posts/types';
import { measureOf, rateSamples, type ResultRules } from '../../shared/samples/result';
import { NO_ANALYSIS } from '../../shared/samples/analysis';
import type { SamplePlatform } from '../../shared/samples/types';
import type { QueueRules } from '../../shared/scheduler/slots';
import type { ChangeResult, SkipReason } from '../../shared/scheduler/types';
import type { PostsService } from '../posts/service';
import type { SamplesService } from '../samples/service';
import type { TargetsRepository } from '../scheduler/targets';
import { AI_TAG, LEAD_MINUTES, TOOLS, type ToolName } from './definitions';
import type { CallTool } from './protocol';
import { findProblem } from './schema';

export interface ToolDeps {
  accounts: {
    list: () => Pick<Account, 'id' | 'name' | 'platform' | 'type' | 'authMode' | 'status'>[];
    getQueueRules: (id: string) => QueueRules;
  };
  samples: Pick<SamplesService, 'list' | 'save' | 'transaction'>;
  posts: Pick<PostsService, 'list' | 'get' | 'createDrafts'>;
  targets: Pick<TargetsRepository, 'schedule' | 'unschedule'>;
  fetcher: { get: () => Fetch | null; start: () => void };
  resultRules: () => ResultRules;
  /** The user lets an AI plan posts. */
  canSchedule: () => boolean;
  /** The user knows the risk of collecting posts. */
  riskAccepted: () => boolean;
  /** Pages load only while the user can see them. */
  showBrowser: () => void;
  onSamplesChanged: () => void;
  onPostsChanged: () => void;
  now?: () => Date;
}

type Values = Record<string, unknown>;
interface Item {
  postId: string;
  accountId?: string;
  at?: string;
}

/** A text whose message is for the AI. */
class ToolError extends Error {}

const TEXT_MAX = 4000;
const MINUTE = 60_000;

function parseTime(value: string, name: string): Date {
  const time = new Date(value);
  // A day alone would be read as midnight in London.
  if (Number.isNaN(time.getTime()) || !value.includes('T')) {
    throw new ToolError(`${name} must be a date with a time, like 2027-01-31T09:00:00+07:00`);
  }
  return time;
}

const reasonText = (reason: SkipReason): string => {
  switch (reason.code) {
    case 'DAILY_LIMIT':
      return `The account has its ${String(reason.rules.dailyLimit)} posts for that day`;
    case 'SPACING':
      return `Less than ${String(reason.rules.spacingMinutes)} minutes from another post`;
    case 'WINDOW':
      return `Outside of ${reason.rules.windowStart} to ${reason.rules.windowEnd}`;
    case 'PAST_TIME':
      return 'The time is over';
    case 'WRONG_STATUS':
      return `Not possible for a post with the status ${reason.status}`;
    case 'VIDEO':
      return 'The video does not fit the rules of the website';
    case 'NO_ACCOUNT':
      return 'The account was deleted';
  }
};

const clip = (text: string): { text: string; cutOff?: true } =>
  text.length > TEXT_MAX ? { text: text.slice(0, TEXT_MAX), cutOff: true } : { text };

/** Runs the tools of an AI app. Mistakes come back as text, so that the AI can correct them. */
export function createMcpTools(deps: ToolDeps): CallTool {
  const { accounts, samples, posts, targets, fetcher } = deps;
  const now = deps.now ?? (() => new Date());

  const fetchStatus = (): unknown => {
    const fetch = fetcher.get();
    if (!fetch) return { status: 'none' };
    return {
      ...{ status: fetch.status, startedAt: fetch.startedAt },
      ...(fetch.waiting && {
        problem: 'Waiting: the user has to show the browser page of the app on the screen.',
      }),
      newSamples: fetch.items.reduce((sum, { added }) => sum + added, 0),
      bookmarks: fetch.items.map(({ name, status, reason, read, added }) => ({
        ...{ name, status, reason, read, added },
      })),
    };
  };

  const listSamples = (values: Values): unknown => {
    const { savedSince, publishedSince, platform, channel, query, result } = values as Record<
      string,
      string | undefined
    >;
    const {
      sort = 'newest',
      includeAi = 'no',
      offset = 0,
      limit = 30,
    } = values as { sort?: string; includeAi?: string; offset?: number; limit?: number };
    const has = (value: string, part: string): boolean =>
      value.normalize('NFC').toLowerCase().includes(part.normalize('NFC').toLowerCase());
    const since = savedSince === undefined ? null : parseTime(savedSince, 'savedSince');
    if (publishedSince !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(publishedSince)) {
      throw new ToolError('publishedSince must be a day like 2027-01-31');
    }
    const all = samples.list();
    const ratings = rateSamples(all, deps.resultRules());
    const found = all.filter(
      (sample) =>
        (includeAi === 'yes' || !sample.tags.includes(AI_TAG)) &&
        (since === null || new Date(sample.createdAt) >= since) &&
        // A post without a day may be older.
        (publishedSince === undefined || (sample.publishedOn ?? '') >= publishedSince) &&
        (platform === undefined || sample.platform === platform) &&
        (channel === undefined || has(sample.channel, channel)) &&
        (query === undefined || has(sample.text, query)) &&
        (result === undefined || ratings.get(sample.id)?.result === result),
    );
    if (sort === 'engagement') {
      const score = new Map(found.map((sample) => [sample, measureOf(sample, 'engagement') ?? -1]));
      found.sort((a, b) => (score.get(b) ?? 0) - (score.get(a) ?? 0));
    }
    return {
      total: found.length,
      offset,
      samples: found.slice(offset, offset + limit).map((sample) => ({
        ...{ id: sample.id, platform: sample.platform, channel: sample.channel },
        ...clip(sample.text),
        ...{ link: sample.link, publishedOn: sample.publishedOn, savedAt: sample.createdAt },
        ...{ views: sample.metrics?.views ?? null, likes: sample.metrics?.likes ?? null },
        ...{ comments: sample.metrics?.comments ?? null, shares: sample.metrics?.shares ?? null },
        ...{ result: ratings.get(sample.id)?.result ?? null, tags: sample.tags },
      })),
    };
  };

  const saveSamples = (values: Values): unknown => {
    const items = values['samples'] as {
      platform: SamplePlatform;
      text: string;
      note?: string;
      tags?: string[];
    }[];
    const results = samples.transaction(() =>
      items.map(({ platform, text, note = '', tags = [] }) => {
        const { status, id } = samples.save(
          {
            ...{ id: null, platform, text, note, channel: '', link: '', publishedOn: null },
            ...{ tags: [...new Set([AI_TAG, ...tags])], imageIds: [], manualResult: null },
            ...{ analysis: NO_ANALYSIS, recordedOn: null },
            metrics: { views: null, likes: null, comments: null, shares: null },
          },
          false,
        );
        return { status, sampleId: id };
      }),
    );
    deps.onSamplesChanged();
    return { samples: results };
  };

  const describe = (post: Post, target: PostTarget) => {
    const account = accounts.list().find(({ id }) => id === target.accountId);
    const own = post.variations.find(({ accountId }) => accountId === target.accountId);
    return {
      ...{ postId: post.id, accountId: target.accountId, accountName: target.accountName },
      ...(account && { posting: account.authMode === 'api' ? 'automatic' : 'manual' }),
      ...{ status: target.status, scheduledAt: target.scheduledAt, error: target.lastError },
      ...clip(own?.text ?? post.text),
    };
  };

  const listPosts = (values: Values): unknown => {
    const { status, from, to } = values as Record<string, string | undefined>;
    const limit = (values['limit'] as number | undefined) ?? 50;
    const start = from === undefined ? null : parseTime(from, 'from');
    const end = to === undefined ? null : parseTime(to, 'to');
    const found = posts
      .list()
      .flatMap((post) => post.targets.map((target) => ({ post, target })))
      .filter(({ target }) => {
        if (status !== undefined && target.status !== status) return false;
        if (!start && !end) return true;
        if (target.scheduledAt === null) return false;
        const at = new Date(target.scheduledAt);
        return (!start || at >= start) && (!end || at < end);
      })
      .sort((a, b) => (a.target.scheduledAt ?? '~').localeCompare(b.target.scheduledAt ?? '~'));
    return {
      total: found.length,
      posts: found.slice(0, limit).map(({ post, target }) => describe(post, target)),
    };
  };

  const createPosts = (values: Values): unknown => {
    const drafts = values['posts'] as {
      text: string;
      link?: string;
      accountIds: string[];
      sampleIds?: string[];
    }[];
    const known = new Set(accounts.list().map(({ id }) => id));
    const unknown = drafts.flatMap(({ accountIds }) => accountIds).find((id) => !known.has(id));
    if (unknown !== undefined) throw new ToolError(`There is no account with the id ${unknown}`);
    const ids = posts.createDrafts(
      drafts.map(({ link = '', ...draft }) => ({ ...draft, link })),
      'llm',
    );
    deps.onPostsChanged();
    // The library shows how often a sample was used.
    deps.onSamplesChanged();
    return { posts: ids.map((postId) => ({ postId, status: 'draft' })) };
  };

  /** Runs a change for every account of the items. */
  const changeItems = (values: Values, change: (id: string, item: Item) => ChangeResult) => {
    if (!deps.canSchedule()) {
      throw new ToolError(
        'The user does not let an AI change the schedule. It can be allowed under "Connect AI" in the app.',
      );
    }
    const items = values['items'] as Item[];
    // Finds mistakes before anything is changed.
    const planned = items.map((item) => {
      const found = posts
        .get(item.postId)
        .targets.filter(({ accountId }) => !item.accountId || accountId === item.accountId);
      if (found.length === 0) throw new ToolError(`Post ${item.postId} is not for this account`);
      if (item.at !== undefined) parseTime(item.at, 'at');
      return { item, found };
    });
    const results = planned.flatMap(({ item, found }) =>
      found.map(({ id }) => {
        const { skipped } = change(id, item);
        const post = posts.get(item.postId);
        const target = post.targets.find((other) => other.id === id);
        const [refused] = skipped;
        const { text: _text, ...rest } = target ? describe(post, target) : { text: '' };
        return {
          ...rest,
          ...(refused && {
            refused: reasonText(refused.reason),
            suggestedTime: refused.suggestedSlot,
          }),
        };
      }),
    );
    deps.onPostsChanged();
    return { posts: results };
  };

  const schedulePost = (id: string, { at }: Item): ChangeResult => {
    const earliest = new Date(now().getTime() + LEAD_MINUTES * MINUTE);
    if (at !== undefined) return targets.schedule([id], parseTime(at, 'at'));
    const first = targets.schedule([id], earliest);
    const slot = first.skipped[0]?.suggestedSlot;
    return slot ? targets.schedule([id], new Date(slot)) : first;
  };

  const run: Record<ToolName, (values: Values) => unknown> = {
    list_accounts: () => ({
      now: now().toISOString(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      accounts: accounts.list().map(({ id, name, platform, type, authMode, status }) => ({
        ...{ id, name, platform, type, status },
        posting: authMode === 'api' ? 'automatic' : 'manual',
        queueRules: accounts.getQueueRules(id),
      })),
    }),
    fetch_new_posts: () => {
      if (!deps.riskAccepted()) {
        throw new ToolError(
          'The user has to click "Get new posts" in the browser of the app once and accept the risk there. You cannot do that for them.',
        );
      }
      deps.showBrowser();
      fetcher.start();
      return fetchStatus();
    },
    get_fetch_status: fetchStatus,
    list_samples: listSamples,
    save_samples: saveSamples,
    create_posts: createPosts,
    list_posts: listPosts,
    schedule_posts: (values) => {
      const earliest = now().getTime() + LEAD_MINUTES * MINUTE;
      for (const { at } of values['items'] as Item[]) {
        if (at !== undefined && parseTime(at, 'at').getTime() < earliest) {
          throw new ToolError(`at must be at least ${String(LEAD_MINUTES)} minutes from now`);
        }
      }
      return changeItems(values, schedulePost);
    },
    unschedule_posts: (values) => changeItems(values, (id) => targets.unschedule([id])),
  };

  return (name, args) => {
    const tool = TOOLS.find((item) => item.name === name);
    const answer = (): { text: string; isError: boolean } => {
      if (!tool) return { text: 'Unknown tool', isError: true };
      const problem = findProblem(tool.inputSchema, args);
      if (problem) return { text: problem, isError: true };
      try {
        return { text: JSON.stringify(run[tool.name](args as Values)), isError: false };
      } catch (err) {
        return { text: err instanceof Error ? err.message : String(err), isError: true };
      }
    };
    return Promise.resolve(answer());
  };
}
