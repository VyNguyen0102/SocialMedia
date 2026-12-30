import { Notification } from 'electron';
import type { MainI18n } from '../i18n';

/** Shows system notifications that it is time to post by hand. */
export function createReminder(
  { t }: Pick<MainI18n, 't'>,
  onClick: (targetId: string) => void,
): (target: { id: string; accountName: string }) => void {
  // Without a reference, a notification can disappear with its click handler.
  const shown = new Map<string, Notification>();
  return ({ id, accountName }) => {
    if (!Notification.isSupported()) return;
    const notification = new Notification({
      title: t('reminder.title', { name: accountName }),
      body: t('reminder.body'),
    });
    shown.set(id, notification);
    notification.on('click', () => onClick(id));
    notification.on('close', ({ reason }) => {
      // Windows then keeps it in the Action Center, where it can still be clicked.
      if (reason === 'timedOut') return;
      if (shown.get(id) === notification) shown.delete(id);
    });
    notification.show();
  };
}
