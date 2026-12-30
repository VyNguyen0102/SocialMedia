import { DEFAULT_GRAPH_VERSION } from '../../shared/facebook/types';
import type { SettingsRepository } from '../settings/repository';

export interface FacebookEndpoints {
  graphBase: string;
  dialogBase: string;
  redirectUrl: string;
  /** Login page and cookie domain for personal profiles. */
  loginUrl: string;
  cookieDomain: string;
}

const PRODUCTION: FacebookEndpoints = {
  graphBase: 'https://graph.facebook.com',
  dialogBase: 'https://www.facebook.com',
  redirectUrl: 'https://www.facebook.com/connect/login_success.html',
  loginUrl: 'https://www.facebook.com/',
  cookieDomain: 'facebook.com',
};

/** Tests replace the endpoints with a local server; a packaged app never does. */
export function getFacebookEndpoints(
  isPackaged: boolean,
  env: NodeJS.ProcessEnv = process.env,
): FacebookEndpoints {
  const override = env['SMM_TEST_FACEBOOK'];
  if (isPackaged || !override) return PRODUCTION;
  return { ...PRODUCTION, ...(JSON.parse(override) as Partial<FacebookEndpoints>) };
}

export interface GraphConfig extends FacebookEndpoints {
  version: string;
}

/** Every Graph and login dialog URL is built from this. */
export function getGraphConfig(
  settings: SettingsRepository,
  endpoints: FacebookEndpoints,
): GraphConfig {
  return { ...endpoints, version: settings.get('facebook.graphVersion') || DEFAULT_GRAPH_VERSION };
}
