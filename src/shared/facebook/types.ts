export interface FacebookPage {
  id: string;
  name: string;
}

/** A login that did not reach the user's pages. */
export type LoginFailure =
  | { status: 'not_configured'; missing: ('appId' | 'appSecret')[] }
  | { status: 'cancelled' | 'config_error' | 'state_mismatch' }
  | { status: 'failed'; message: string };

export type ConnectResult =
  | { status: 'pages'; pages: FacebookPage[]; missingScopes: string[] }
  | { status: 'no_pages'; missingScopes: string[] }
  | LoginFailure;

export type ReconnectResult = { status: 'reconnected' | 'page_not_found' } | LoginFailure;

export const APP_SECRET_NAME = 'facebook.app_secret';

/** Released on 29 July 2026. Meta supports each version for about two years. */
export const DEFAULT_GRAPH_VERSION = 'v26.0';

/** Setup steps shown in Settings > Facebook, with the Meta page that explains each. */
export const SETUP_DOCS = {
  product: 'https://developers.facebook.com/docs/facebook-login/overview',
  clientOAuth: 'https://developers.facebook.com/docs/facebook-login/security',
  embeddedOAuth: 'https://developers.facebook.com/docs/facebook-login/security',
  redirectUri: 'https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow',
  devMode: 'https://developers.facebook.com/docs/development/build-and-test',
  instagram: 'https://developers.facebook.com/docs/instagram-platform/content-publishing/',
} as const;

export type SetupStep = keyof typeof SETUP_DOCS;
