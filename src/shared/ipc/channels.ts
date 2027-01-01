/**
 * Single allow-list for all IPC traffic between main, preload and renderer.
 *
 * - IPC_CHANNELS: request/response channels (renderer -> main via invoke).
 * - IPC_EVENTS: push events (main -> renderer).
 *
 * Every later feature adds its channels and events here. Nothing may use raw
 * ipcRenderer.invoke / ipcRenderer.on / webContents.send outside the helpers in
 * src/preload/api.ts, src/main/ipc/register.ts and src/main/ipc/events.ts.
 */

import type { GeneratePostsInput, GeneratePostsResult, VariationResult } from '../ai/generate';
import type { PromptTemplate } from '../ai/prompts';
import type { AiKind, AiProvider, AiProviderInput, AiTestResult } from '../ai/types';
import type { AccountsData, DeleteAccountResult, Platform, Tag } from '../accounts/types';
import type { NetworkInfo, NetworkInput, ProxyTestResult } from '../accounts/network';
import type { ConnectResult, ReconnectResult, SetupStep } from '../facebook/types';
import type { BrowserAction, BrowserInfo, Layout, PaneBounds } from '../browser/tabs';
import type { GenerateImagesInput, GenerateImagesResult } from '../ai/images';
import type { AttachedVideo, CreateJobInput, VideoJob } from '../ai/videos';
import type { BackupInfo, ExportResult } from '../backup/types';
import type { ThreadsConnectResult } from '../threads/types';
import type { UpdateState } from '../update/types';
import type { CropRequest } from '../media/crop';
import type { ImportCheck, ImportOutcome } from '../import/types';
import type { LogLevel, LogPage } from '../logging/types';
import type { DeleteMediaResult, ImportResult, MediaItem } from '../media/types';
import type { DeletePostResult, Post, PostInput } from '../posts/types';
import type { Product, ProductInput } from '../maker/product';
import type { ReviewInput, ReviewResult } from '../maker/review';
import type { MakerDraft, WriteInput, WriteResult } from '../maker/write';
import type { SampleImportCheck, SampleImportOutcome } from '../samples/import';
import type { Analysis, AnalyzeResult } from '../samples/analysis';
import type {
  Sample,
  SampleInput,
  SamplePlatform,
  SaveSampleResult,
  PublishedPost,
} from '../samples/types';
import type { VideoRule } from '../media/video-rules';
import type { Bookmark } from '../browser/bookmarks';
import type { PagePosts } from '../browser/page-posts';
import type { BookmarkState, Fetch, FetchAction } from '../collect/fetch';
import type { Scan, ScanAction, ScanOptions } from '../collect/scan';
import type { McpInfo } from '../mcp/types';
import type { AssistedInfo, AssistedOutcome } from '../assisted/types';
import type { QueueRules } from '../scheduler/slots';
import type {
  ChangeResult,
  PublishAttempt,
  SchedulerInfo,
  StatusFilter,
  TargetPage,
  TargetRow,
} from '../scheduler/types';
import type {
  SecretDeleted,
  SecretEntry,
  SecretRef,
  SecretSaved,
  SecretStatus,
} from '../secrets/types';
import type { StatsData, StatsRange } from '../stats/stats';
import type { SettingKey, SettingSetRequest, SettingValue } from '../settings/schema';
import type { IpcResult } from './errors';

/** Describes one request/response channel. */
export interface ChannelSpec<Args extends unknown[], Res> {
  args: Args;
  response: Res;
}

/** Request/response channel map: channel name -> argument and response types. */
export interface IpcChannelMap {
  'app:getVersion': ChannelSpec<[], string>;
  'update:get': ChannelSpec<[], IpcResult<UpdateState>>;
  'update:check': ChannelSpec<[], IpcResult<void>>;
  'update:apply': ChannelSpec<[], IpcResult<void>>;
  'update:dismiss': ChannelSpec<[], IpcResult<void>>;
  'settings:get': ChannelSpec<[{ key: SettingKey }], IpcResult<SettingValue<SettingKey>>>;
  'settings:set': ChannelSpec<[SettingSetRequest], IpcResult<SettingValue<SettingKey>>>;
  'secrets:set': ChannelSpec<[SecretEntry], IpcResult<SecretSaved>>;
  'secrets:get': ChannelSpec<[SecretRef], IpcResult<SecretStatus>>;
  'secrets:delete': ChannelSpec<[SecretRef], IpcResult<SecretDeleted>>;
  'accounts:list': ChannelSpec<[], IpcResult<AccountsData>>;
  /** Opens a window where the user logs in on the platform's website. */
  'accounts:addPersonal': ChannelSpec<
    [{ platform: Platform; name: string }],
    IpcResult<{ id: string }>
  >;
  'accounts:openLogin': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** Starts a check of all accounts; accounts:changed reports the start and the end. */
  'accounts:checkNow': ChannelSpec<[], IpcResult<void>>;
  /** Ends the checkpoint status of a personal profile. */
  'accounts:markResolved': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'accounts:setTag': ChannelSpec<
    [{ accountId: string; tagId: string; assigned: boolean }],
    IpcResult<void>
  >;
  'accounts:getNetwork': ChannelSpec<[{ id: string }], IpcResult<NetworkInfo>>;
  /** Reloads the account's open tab. */
  'accounts:setNetwork': ChannelSpec<[{ id: string; settings: NetworkInput }], IpcResult<void>>;
  /** Tests the values of the form, saved or not. */
  'accounts:testProxy': ChannelSpec<
    [{ id: string; settings: NetworkInput }],
    IpcResult<ProxyTestResult>
  >;
  'accounts:countBlocking': ChannelSpec<[{ id: string }], IpcResult<number>>;
  'accounts:delete': ChannelSpec<[{ id: string }], IpcResult<DeleteAccountResult>>;
  'tags:create': ChannelSpec<[{ name: string; color?: string }], IpcResult<Tag>>;
  'tags:update': ChannelSpec<[Tag], IpcResult<Tag>>;
  'tags:delete': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'facebook:connect': ChannelSpec<
    [{ differentAccount: boolean; platform: 'facebook' | 'instagram' }],
    IpcResult<ConnectResult>
  >;
  /** accountId: only renew the login of this account. */
  'threads:connect': ChannelSpec<
    [{ accountId: string | null; differentAccount: boolean }],
    IpcResult<ThreadsConnectResult>
  >;
  /** Gets a new token for a connected page. */
  'facebook:reconnect': ChannelSpec<
    [{ accountId: string; differentAccount: boolean }],
    IpcResult<ReconnectResult>
  >;
  /** Returns the number of saved pages. */
  'facebook:savePages': ChannelSpec<[{ ids: string[] }], IpcResult<number>>;
  'facebook:openDocs': ChannelSpec<[{ step: SetupStep }], IpcResult<void>>;
  'media:list': ChannelSpec<[], IpcResult<MediaItem[]>>;
  /** Paths come from window.api.getPathForFile(). One result per path. */
  'media:import': ChannelSpec<[{ paths: string[] }], IpcResult<ImportResult[]>>;
  'media:isAnimated': ChannelSpec<[{ id: string }], IpcResult<boolean>>;
  /** Stores the region as a new item. */
  'media:crop': ChannelSpec<[CropRequest], IpcResult<ImportResult>>;
  'images:generate': ChannelSpec<[GenerateImagesInput], IpcResult<GenerateImagesResult>>;
  /** Puts the chosen images of a dialog into the library and drops the others. */
  'images:save': ChannelSpec<[{ session: string; indexes: number[] }], IpcResult<MediaItem[]>>;
  'images:close': ChannelSpec<[{ session: string }], IpcResult<void>>;
  /** Video jobs, newest first. */
  'jobs:list': ChannelSpec<[], IpcResult<VideoJob[]>>;
  'jobs:create': ChannelSpec<[CreateJobInput], IpcResult<string>>;
  'jobs:cancel': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'jobs:retryDownload': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'media:delete': ChannelSpec<[{ id: string; confirmed: boolean }], IpcResult<DeleteMediaResult>>;
  'posts:list': ChannelSpec<[], IpcResult<Post[]>>;
  'posts:get': ChannelSpec<[{ id: string }], IpcResult<Post>>;
  /** Returns the id of the post. */
  'posts:save': ChannelSpec<[PostInput], IpcResult<string>>;
  'posts:delete': ChannelSpec<[{ id: string; confirmed: boolean }], IpcResult<DeletePostResult>>;
  'samples:list': ChannelSpec<[], IpcResult<Sample[]>>;
  /** merge: a new sample updates the one with the same text, if there is one. */
  'samples:save': ChannelSpec<
    [{ input: SampleInput; merge: boolean }],
    IpcResult<SaveSampleResult>
  >;
  /** Asks the default text provider about a post. Saves nothing. */
  'samples:analyze': ChannelSpec<
    [{ text: string; platform: SamplePlatform }],
    IpcResult<AnalyzeResult>
  >;
  'samples:saveAnalysis': ChannelSpec<[{ id: string; analysis: Analysis }], IpcResult<void>>;
  'samples:setFavorite': ChannelSpec<[{ id: string; favorite: boolean }], IpcResult<void>>;
  'samples:delete': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** Opens the original post in the user's own browser. */
  'samples:openLink': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** Lets the user choose a file; null if canceled. */
  'samples:chooseFile': ChannelSpec<[], IpcResult<SampleImportCheck | null>>;
  /** Saves the valid rows of a check. */
  'samples:import': ChannelSpec<[{ id: string }], IpcResult<SampleImportOutcome>>;
  /** These two return false if the user cancels. */
  'samples:saveTemplate': ChannelSpec<[], IpcResult<boolean>>;
  'samples:saveReport': ChannelSpec<[{ id: string }], IpcResult<boolean>>;
  /** at is an ISO time. */
  'targets:schedule': ChannelSpec<
    [{ ids: string[]; at: string; atomic?: boolean }],
    IpcResult<ChangeResult>
  >;
  'targets:list': ChannelSpec<[{ filter: StatusFilter; offset: number }], IpcResult<TargetPage>>;
  /** from and to are ISO times. */
  'targets:between': ChannelSpec<[{ from: string; to: string }], IpcResult<TargetRow[]>>;
  'targets:log': ChannelSpec<[{ id: string }], IpcResult<PublishAttempt[]>>;
  'targets:retry': ChannelSpec<[{ id: string; confirmed: boolean }], IpcResult<ChangeResult>>;
  'targets:reschedule': ChannelSpec<[{ ids: string[]; at: string }], IpcResult<ChangeResult>>;
  'targets:deleteDrafts': ChannelSpec<[{ ids: string[] }], IpcResult<ChangeResult>>;
  'targets:openPost': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'targets:openPage': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'targets:addToQueue': ChannelSpec<[{ ids: string[] }], IpcResult<ChangeResult>>;
  'targets:unschedule': ChannelSpec<[{ ids: string[] }], IpcResult<ChangeResult>>;
  'accounts:setNote': ChannelSpec<[{ id: string; note: string }], IpcResult<void>>;
  'accounts:getQueueRules': ChannelSpec<[{ id: string }], IpcResult<QueueRules>>;
  'accounts:setQueueRules': ChannelSpec<[{ id: string; rules: QueueRules }], IpcResult<void>>;
  'media:getVideoRules': ChannelSpec<[], IpcResult<VideoRule[]>>;
  'scheduler:get': ChannelSpec<[], IpcResult<SchedulerInfo>>;
  'scheduler:setPaused': ChannelSpec<[{ paused: boolean }], IpcResult<void>>;
  'scheduler:postNow': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'scheduler:snooze': ChannelSpec<[{ id: string; minutes: number }], IpcResult<void>>;
  /** Returns an error text, or '' if the message was sent. */
  'telegram:test': ChannelSpec<[], IpcResult<string>>;
  'assisted:list': ChannelSpec<[], IpcResult<AssistedInfo[]>>;
  'assisted:start': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'assisted:finish': ChannelSpec<[{ id: string; outcome: AssistedOutcome }], IpcResult<void>>;
  /** Returns an error text, or '' if the folder opened. */
  'assisted:openSelectorFolder': ChannelSpec<[], IpcResult<string>>;
  'scheduler:skip': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'ai:list': ChannelSpec<[{ kind: AiKind }], IpcResult<AiProvider[]>>;
  /** Returns the id of the provider. */
  'ai:save': ChannelSpec<[AiProviderInput], IpcResult<string>>;
  'ai:delete': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'ai:setDefault': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** Tests the values of the form, saved or not. */
  'ai:test': ChannelSpec<[AiProviderInput], IpcResult<AiTestResult>>;
  /** Writes drafts with the default text provider. */
  'ai:writePosts': ChannelSpec<[GeneratePostsInput], IpcResult<GeneratePostsResult>>;
  /** Rewrites a text for one account; saves nothing. */
  'ai:writeVariation': ChannelSpec<
    [{ text: string; accountId: string }],
    IpcResult<VariationResult>
  >;
  'prompts:list': ChannelSpec<[], IpcResult<PromptTemplate[]>>;
  /** Returns the id of the template. */
  'prompts:save': ChannelSpec<
    [{ id: string | null; name: string; body: string }],
    IpcResult<string>
  >;
  'prompts:reset': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'prompts:delete': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** Lets the user choose a file; null if canceled. */
  'import:chooseFile': ChannelSpec<[], IpcResult<ImportCheck | null>>;
  'import:checkAnswer': ChannelSpec<[{ answer: string }], IpcResult<ImportCheck>>;
  /** Imports the valid rows of a check. */
  'import:run': ChannelSpec<[{ id: string }], IpcResult<ImportOutcome>>;
  /** These two return false if the user cancels. */
  'import:saveTemplate': ChannelSpec<[], IpcResult<boolean>>;
  'import:saveReport': ChannelSpec<[{ id: string }], IpcResult<boolean>>;
  /** password: also export tokens and keys. null if the user cancels. */
  'backup:export': ChannelSpec<[{ password: string | null }], IpcResult<ExportResult | null>>;
  /** Lets the user choose a backup and checks it. */
  'backup:open': ChannelSpec<[], IpcResult<BackupInfo | null>>;
  'backup:close': ChannelSpec<[], IpcResult<void>>;
  /** Replaces all data; the app starts again. */
  'backup:restore': ChannelSpec<[{ id: string; password: string | null }], IpcResult<void>>;
  'products:list': ChannelSpec<[], IpcResult<Product[]>>;
  /** Returns the id of the product. */
  'products:save': ChannelSpec<[ProductInput], IpcResult<string>>;
  'products:delete': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** Asks the default text provider for versions of a post. Saves nothing. */
  'maker:review': ChannelSpec<[ReviewInput], IpcResult<ReviewResult>>;
  'samples:fromPost': ChannelSpec<[{ targetId: string }], IpcResult<PublishedPost>>;
  'maker:write': ChannelSpec<[WriteInput], IpcResult<WriteResult>>;
  /** Saves all drafts or none. Returns the ids of the posts. */
  'maker:saveDrafts': ChannelSpec<[MakerDraft[]], IpcResult<string[]>>;
  'stats:get': ChannelSpec<[{ range: StatsRange }], IpcResult<StatsData>>;
  /** keys: the accounts to include. Returns false if the user cancels. */
  'stats:export': ChannelSpec<[{ range: StatsRange; keys: string[] }], IpcResult<boolean>>;
  'logs:write': ChannelSpec<[{ level: LogLevel; message: string }], void>;
  'logs:read': ChannelSpec<[{ level: LogLevel | 'all' }], IpcResult<LogPage>>;
  /** Returns an error text, or '' if the folder was opened. */
  'logs:openFolder': ChannelSpec<[], IpcResult<string>>;
  'browser:get': ChannelSpec<[], IpcResult<BrowserInfo>>;
  'browser:open': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'browser:activate': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'browser:close': ChannelSpec<[{ id: string }], IpcResult<void>>;
  'browser:setLayout': ChannelSpec<[{ layout: Layout }], IpcResult<void>>;
  'browser:run': ChannelSpec<[{ id: string; action: BrowserAction }], IpcResult<void>>;
  'browser:navigate': ChannelSpec<[{ id: string; address: string }], IpcResult<void>>;
  'browser:setBounds': ChannelSpec<[PaneBounds[]], IpcResult<void>>;
  'browser:setNoteOpen': ChannelSpec<[{ open: boolean }], IpcResult<void>>;
  /** The posts on the account's open page. */
  'browser:readPosts': ChannelSpec<[{ id: string }], IpcResult<PagePosts>>;
  /** Opens the text of a post that starts with start; false if the post is gone. */
  'browser:showWholePost': ChannelSpec<
    [{ id: string; element: number; start: string }],
    IpcResult<boolean>
  >;
  /** Bookmarks of all accounts; browser:changed reports changes. */
  'bookmarks:list': ChannelSpec<[], IpcResult<Bookmark[]>>;
  'bookmarks:save': ChannelSpec<[Omit<Bookmark, 'id'>], IpcResult<void>>;
  'bookmarks:delete': ChannelSpec<[{ id: string }], IpcResult<void>>;
  /** The scan of a page for its best posts, or null; collect:changed reports changes. */
  'collect:get': ChannelSpec<[], IpcResult<Scan | null>>;
  /** Scans the open page of the account. */
  'collect:start': ChannelSpec<[ScanOptions & { accountId: string }], IpcResult<void>>;
  'collect:run': ChannelSpec<[{ action: ScanAction }], IpcResult<void>>;
  /** The pass over all bookmarks for new posts, or null; collect:changed reports changes. */
  'collect:getFetch': ChannelSpec<[], IpcResult<Fetch | null>>;
  'collect:fetch': ChannelSpec<[], IpcResult<void>>;
  /** Reads again what failed for the account. */
  'collect:retryFetch': ChannelSpec<[{ accountId: string }], IpcResult<void>>;
  'collect:runFetch': ChannelSpec<[{ action: FetchAction }], IpcResult<void>>;
  'collect:bookmarks': ChannelSpec<[], IpcResult<BookmarkState[]>>;
  /** The connection for AI apps; mcp:changed reports changes. */
  'mcp:get': ChannelSpec<[], IpcResult<McpInfo>>;
}

/** Event map: event name -> payload type. */
export interface IpcEventMap {
  'app:ready': { version: string };
  /** Accounts, their tags or their status changed. */
  'accounts:changed': null;
  'update:changed': null;
  'media:changed': null;
  'posts:changed': null;
  'samples:changed': null;
  'products:changed': null;
  'browser:changed': null;
  'collect:changed': null;
  'mcp:changed': null;
  /** AI providers changed. */
  'ai:changed': null;
  'prompts:changed': null;
  /** Number of images that are done or failed. */
  'images:progress': { session: string; done: number };
  'jobs:changed': null;
  'jobs:attached': AttachedVideo;
  /** Posting by hand started, went on or ended. */
  'assisted:changed': null;
  /** The window has to show this page of the app. */
  'app:navigate': { path: string };
}

export type IpcChannel = keyof IpcChannelMap;
export type IpcEvent = keyof IpcEventMap;

export type IpcArgs<C extends IpcChannel> = IpcChannelMap[C]['args'];
export type IpcResponse<C extends IpcChannel> = IpcChannelMap[C]['response'];
export type IpcEventPayload<E extends IpcEvent> = IpcEventMap[E];

/**
 * Runtime allow-list of channels. The `satisfies` clause makes the compiler
 * fail if a channel is in the type map but missing here, or the other way round.
 */
export const IPC_CHANNELS = {
  'app:getVersion': true,
  'update:get': true,
  'update:check': true,
  'update:apply': true,
  'update:dismiss': true,
  'settings:get': true,
  'settings:set': true,
  'secrets:set': true,
  'secrets:get': true,
  'secrets:delete': true,
  'accounts:list': true,
  'accounts:addPersonal': true,
  'accounts:openLogin': true,
  'accounts:checkNow': true,
  'accounts:markResolved': true,
  'accounts:setTag': true,
  'accounts:getNetwork': true,
  'accounts:setNetwork': true,
  'accounts:testProxy': true,
  'accounts:countBlocking': true,
  'accounts:delete': true,
  'tags:create': true,
  'tags:update': true,
  'tags:delete': true,
  'facebook:connect': true,
  'threads:connect': true,
  'facebook:reconnect': true,
  'facebook:savePages': true,
  'facebook:openDocs': true,
  'media:list': true,
  'media:import': true,
  'media:isAnimated': true,
  'media:crop': true,
  'images:generate': true,
  'images:save': true,
  'images:close': true,
  'jobs:list': true,
  'jobs:create': true,
  'jobs:cancel': true,
  'jobs:retryDownload': true,
  'media:delete': true,
  'posts:list': true,
  'posts:get': true,
  'posts:save': true,
  'posts:delete': true,
  'products:list': true,
  'products:save': true,
  'products:delete': true,
  'maker:review': true,
  'samples:fromPost': true,
  'maker:write': true,
  'maker:saveDrafts': true,
  'samples:list': true,
  'samples:save': true,
  'samples:analyze': true,
  'samples:saveAnalysis': true,
  'samples:setFavorite': true,
  'samples:delete': true,
  'samples:openLink': true,
  'samples:chooseFile': true,
  'samples:import': true,
  'samples:saveTemplate': true,
  'samples:saveReport': true,
  'targets:schedule': true,
  'targets:list': true,
  'targets:between': true,
  'targets:log': true,
  'targets:retry': true,
  'targets:reschedule': true,
  'targets:deleteDrafts': true,
  'targets:openPost': true,
  'targets:openPage': true,
  'targets:addToQueue': true,
  'targets:unschedule': true,
  'accounts:setNote': true,
  'accounts:getQueueRules': true,
  'accounts:setQueueRules': true,
  'media:getVideoRules': true,
  'scheduler:get': true,
  'scheduler:setPaused': true,
  'scheduler:postNow': true,
  'scheduler:snooze': true,
  'telegram:test': true,
  'assisted:list': true,
  'assisted:start': true,
  'assisted:finish': true,
  'assisted:openSelectorFolder': true,
  'scheduler:skip': true,
  'ai:list': true,
  'ai:save': true,
  'ai:delete': true,
  'ai:setDefault': true,
  'ai:test': true,
  'ai:writePosts': true,
  'ai:writeVariation': true,
  'prompts:list': true,
  'prompts:save': true,
  'prompts:reset': true,
  'prompts:delete': true,
  'import:chooseFile': true,
  'import:checkAnswer': true,
  'import:run': true,
  'import:saveTemplate': true,
  'import:saveReport': true,
  'backup:export': true,
  'backup:open': true,
  'backup:close': true,
  'backup:restore': true,
  'stats:get': true,
  'stats:export': true,
  'logs:write': true,
  'logs:read': true,
  'logs:openFolder': true,
  'browser:get': true,
  'browser:open': true,
  'browser:activate': true,
  'browser:close': true,
  'browser:setLayout': true,
  'browser:run': true,
  'browser:navigate': true,
  'browser:setBounds': true,
  'browser:setNoteOpen': true,
  'browser:readPosts': true,
  'browser:showWholePost': true,
  'bookmarks:list': true,
  'bookmarks:save': true,
  'bookmarks:delete': true,
  'collect:get': true,
  'collect:start': true,
  'collect:run': true,
  'collect:getFetch': true,
  'collect:fetch': true,
  'collect:retryFetch': true,
  'collect:runFetch': true,
  'collect:bookmarks': true,
  'mcp:get': true,
} as const satisfies Record<IpcChannel, true>;

/** Runtime allow-list of events. */
export const IPC_EVENTS = {
  'app:ready': true,
  'accounts:changed': true,
  'update:changed': true,
  'media:changed': true,
  'posts:changed': true,
  'samples:changed': true,
  'products:changed': true,
  'browser:changed': true,
  'collect:changed': true,
  'mcp:changed': true,
  'assisted:changed': true,
  'ai:changed': true,
  'prompts:changed': true,
  'images:progress': true,
  'jobs:changed': true,
  'jobs:attached': true,
  'app:navigate': true,
} as const satisfies Record<IpcEvent, true>;

export function isIpcChannel(name: unknown): name is IpcChannel {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(IPC_CHANNELS, name);
}

export function isIpcEvent(name: unknown): name is IpcEvent {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(IPC_EVENTS, name);
}

export function unknownChannelError(name: unknown): Error {
  return new Error(`Unknown IPC channel: ${String(name)}`);
}

export function unknownEventError(name: unknown): Error {
  return new Error(`Unknown IPC event: ${String(name)}`);
}
