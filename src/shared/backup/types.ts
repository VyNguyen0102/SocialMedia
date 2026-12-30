export const BACKUP_PASSWORD_MIN = 8;

export interface ExportResult {
  path: string;
  /** Files the database names that no longer exist. */
  missingFiles: number;
  /** Tokens and keys that could not be read. */
  unreadableSecrets: number;
}

/** A backup that was checked and waits for the user's answer. */
export interface BackupInfo {
  id: string;
  createdAt: string;
  appVersion: string;
  includesSecrets: boolean;
}
