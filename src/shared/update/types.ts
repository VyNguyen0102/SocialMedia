export const RELEASES_URL = 'https://github.com/VyNguyen0102/SocialMedia-releases/releases';

export interface UpdateState {
  /** False in development, where there is nothing to update. */
  enabled: boolean;
  checking: boolean;
  /** How the last check ended that the user asked for; null before it. */
  result: 'current' | 'available' | 'failed' | null;
  /** The newer version, if one is known. */
  version: string | null;
  /** Shown on every page: download it, or restart to install it. */
  banner: 'available' | 'ready' | null;
  /** The restart waits for posts on their way, or had to be given up. */
  restart: 'waiting' | 'busy' | null;
}
