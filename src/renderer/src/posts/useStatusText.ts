import { useTranslation } from 'react-i18next';
import type { PostStatus, StatusCounts } from '../../../shared/posts/types';

/** Returns a function that writes counts as "2 posted, 1 failed". */
export function useStatusText(): (counts: StatusCounts) => string {
  const { t, i18n } = useTranslation();
  return (counts) =>
    (Object.entries(counts) as [PostStatus, number][])
      // The most frequent status first; equal ones keep their normal order.
      .sort(([, a], [, b]) => b - a)
      .map(
        ([status, count]) =>
          `${count} ${t(`posts.status.${status}`).toLocaleLowerCase(i18n.language)}`,
      )
      .join(', ');
}
