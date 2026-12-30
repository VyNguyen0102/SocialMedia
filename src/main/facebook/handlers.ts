import { SETUP_DOCS } from '../../shared/facebook/types';
import type { IpcHandlers } from '../ipc/register';
import { CodedError, toIpcResultAsync } from '../ipc/result';
import type { FacebookConnect } from './connect';

export function createFacebookHandlers(
  facebook: FacebookConnect,
  openExternal: (url: string) => Promise<void>,
  onAccountsChanged: () => void,
): IpcHandlers {
  return {
    'facebook:connect': (_event, { differentAccount, platform }) =>
      toIpcResultAsync(() => facebook.connect(differentAccount, platform)),
    'facebook:reconnect': (_event, { accountId, differentAccount }) =>
      toIpcResultAsync(async () => {
        const result = await facebook.reconnect(accountId, differentAccount);
        onAccountsChanged();
        return result;
      }),
    'facebook:savePages': (_event, { ids }) =>
      toIpcResultAsync(async () => {
        const count = await facebook.savePages(ids);
        onAccountsChanged();
        return count;
      }),
    'facebook:openDocs': (_event, { step }) =>
      toIpcResultAsync(async () => {
        if (!Object.hasOwn(SETUP_DOCS, step)) throw new CodedError('NOT_FOUND', 'Unknown step');
        await openExternal(SETUP_DOCS[step]);
      }),
  };
}
