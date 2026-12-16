/**
 * A stock batch's name as staff say it (Flow 3 walk, 17 Dec 2026). A generated code, a long random ID, is shortened
 * to its first part, "Batch 3CF4602C"; a code staff wrote stays as it is. Used on every relief screen that names a batch.
 */
export const batchName = (code: string) => (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(code) ? 'Batch ' + code.slice(0, 8).toUpperCase() : code);
