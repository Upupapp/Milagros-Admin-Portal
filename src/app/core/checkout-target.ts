/** Exact isolated backend readiness binding. No command release from screen approval. */
export const CHECKOUT_TARGET: Readonly<{ api: string; cohort: string; commandsReleased: boolean }> =
  Object.freeze({
    api: 'http://127.0.0.1:3018/api/v1',
    cohort: '92fb8f50-e575-44b7-bf2b-3649a12a3612',
    commandsReleased: false,
  });
