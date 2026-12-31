export type Platform = 'facebook' | 'instagram' | 'threads';
export const PLATFORM_NAMES = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  threads: 'Threads',
} as const satisfies Record<Platform, string>;
export type AccountType = 'fanpage' | 'personal' | 'business' | 'profile';
/** api: the app talks to an official API. browser: the user works in a browser session. */
export type AuthMode = 'api' | 'browser';
export type AccountStatus = 'ok' | 'token_expired' | 'logged_out' | 'checkpoint' | 'unknown';

/** Why a fanpage has the status token_expired. */
export type CheckReason = 'TOKEN_EXPIRED' | 'PERMISSION_REVOKED' | 'PAGE_UNAVAILABLE';

/** The user has to do something before the app can use these accounts again. */
export function needsAttention({ status }: { status: AccountStatus }): boolean {
  return status !== 'ok' && status !== 'unknown';
}

export interface Account {
  id: string;
  platform: Platform;
  type: AccountType;
  authMode: AuthMode;
  externalId: string | null;
  name: string;
  /** Path relative to userData. */
  avatarPath: string | null;
  status: AccountStatus;
  /** Time of the last check that got an answer. */
  lastCheckedAt: string | null;
  /** A CheckReason, or the error text if lastCheckFailedAt is set. */
  lastCheckError: string | null;
  /** Set if the last check got no answer; the status is then an older one. */
  lastCheckFailedAt: string | null;
  /** Electron session partition; null for api accounts. */
  partition: string | null;
  /** Simple HTML; empty if there is no note. Clean it before showing it. */
  note: string;
}

export interface Tag {
  id: string;
  name: string;
  color: string;
}

/** What the Accounts page shows. */
export interface AccountRow {
  id: string;
  platform: Platform;
  type: AccountType;
  authMode: AuthMode;
  name: string;
  avatarUrl: string | null;
  status: AccountStatus;
  lastCheckError: string | null;
  lastCheckFailedAt: string | null;
  tagIds: string[];
  /** Name of an older personal profile that is logged in as the same user. */
  sameUserAs: string | null;
  /** Simple HTML; empty if there is no note. Clean it before showing it. */
  note: string;
}

export interface AccountsData {
  accounts: AccountRow[];
  tags: Tag[];
  /** A check of all accounts is running. */
  checking: boolean;
}

/** blocking: number of posts that must be moved or unscheduled first. */
export type DeleteAccountResult = { deleted: true } | { deleted: false; blocking: number };

export const TAG_NAME_MAX = 30;
export const ACCOUNT_NAME_MAX = 100;
/** Includes the formatting tags. */
export const ACCOUNT_NOTE_MAX = 20_000;

/** The first one is the default. */
export const TAG_COLORS = [
  '#64748B',
  '#EF4444',
  '#F97316',
  '#EAB308',
  '#22C55E',
  '#06B6D4',
  '#3B82F6',
  '#A855F7',
] as const;
