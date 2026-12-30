import type { TFunction } from 'i18next';
import type { VideoViolation } from '../../../shared/media/video-rules';
import type { SkipReason } from '../../../shared/scheduler/types';

export function formatTime(iso: string, language: string): string {
  return new Date(iso).toLocaleString(language, { dateStyle: 'short', timeStyle: 'short' });
}

export function violationText(t: TFunction, { code, params }: VideoViolation): string {
  return t(`video.${code}`, { ...params, defaultValue: code });
}

export function skipReasonText(t: TFunction, reason: SkipReason): string {
  switch (reason.code) {
    case 'DAILY_LIMIT':
    case 'SPACING':
    case 'WINDOW':
      return t(`schedule.reason.${reason.code}`, { ...reason.rules });
    case 'VIDEO':
      return reason.violations.map((violation) => violationText(t, violation)).join('. ');
    case 'WRONG_STATUS':
      return t('schedule.reason.WRONG_STATUS', { status: t(`posts.status.${reason.status}`) });
    default:
      return t(`schedule.reason.${reason.code}`);
  }
}
