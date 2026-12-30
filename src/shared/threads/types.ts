export const THREADS_SECRET_NAME = 'threads.app_secret';

export type ThreadsConnectResult =
  | { status: 'connected' }
  /** Logged in as someone else than the account that should be reconnected. */
  | { status: 'other_account' }
  | { status: 'not_configured' }
  | { status: 'cancelled' | 'config_error' | 'state_mismatch' }
  | { status: 'failed'; message: string };
