import { useState } from 'react';
import type { AccountRow } from '../../../shared/accounts/types';

function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => [...word][0]?.toUpperCase() ?? '')
    .join('');
}

export function Avatar({ account }: { account: AccountRow }): React.JSX.Element {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return account.avatarUrl && failedUrl !== account.avatarUrl ? (
    <img
      className="avatar"
      src={account.avatarUrl}
      alt=""
      onError={() => setFailedUrl(account.avatarUrl)}
    />
  ) : (
    <span className="avatar" aria-hidden="true">
      {initials(account.name)}
    </span>
  );
}
