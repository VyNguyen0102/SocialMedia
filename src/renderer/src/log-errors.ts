function describe(error: unknown): string {
  return error instanceof Error ? (error.stack ?? String(error)) : String(error);
}

/** Writes errors that nothing handles to the app's log. */
export function logUnhandledErrors(): void {
  window.addEventListener('error', (event) =>
    window.api.log.error(event.error ? describe(event.error) : event.message),
  );
  window.addEventListener('unhandledrejection', (event) =>
    window.api.log.error(`Unhandled rejection: ${describe(event.reason)}`),
  );
}
