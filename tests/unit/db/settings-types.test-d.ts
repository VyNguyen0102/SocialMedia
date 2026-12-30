// TC-11: compile-time checks, run by `npm run typecheck`. Never executed.
import type { SettingsRepository } from '../../../src/main/settings/repository';
import type { Api } from '../../../src/shared/ipc/api';

export function typeChecks(repo: SettingsRepository, api: Api['settings']): void {
  repo.set('ui.language', 'vi');
  void api.set('ui.language', 'vi');

  // @ts-expect-error undeclared key
  repo.get('nope');
  // @ts-expect-error old key name
  repo.get('language');
  // @ts-expect-error undeclared key
  repo.set('nope', 1);
  // @ts-expect-error wrong value type
  repo.set('ui.language', 42);
  // @ts-expect-error undeclared key
  void api.get('nope');
  // @ts-expect-error wrong value type
  void api.set('ui.language', 42);
}
