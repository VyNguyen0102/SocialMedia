export type SecretOwnerType = 'account' | 'provider' | 'app';

/** The only owner_id allowed for secrets of owner type 'app'. */
export const APP_SECRET_OWNER_ID = 'app';

export interface SecretRef {
  ownerType: SecretOwnerType;
  ownerId: string;
  /** Matches ^[a-z0-9_.-]{1,64}$ */
  name: string;
}

export interface SecretEntry extends SecretRef {
  value: string;
}

/** What the renderer may know about a secret. Never contains the plaintext. */
export type SecretStatus =
  | { exists: true; masked: string; unreadable: false }
  | { exists: true; masked: null; unreadable: true }
  | { exists: false; masked: null; unreadable: false };

export interface SecretSaved {
  exists: true;
  masked: string;
}

export interface SecretDeleted {
  deleted: boolean;
}
