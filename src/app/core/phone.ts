/**
 * FE-05: how the portal shows a Philippine number. Storage, edits and tel: links keep E.164 (+63…); only what people
 * read changes, in the local form residents know:
 * - mobile (+63 9XX…, 10 digits after +63): "0963 226 0916"
 * - Metro Manila landline (+63 2 + 8 digits): "(02) 8123-4567"
 * - provincial landline (+63 + 2-digit area code + 7 digits, e.g. Masbate 56): "(056) 578-2035"
 * Anything else (another country, a short code such as 911, text the server did not normalise) is shown as it is.
 * The mobile app uses the same rule.
 */
export function localPhone(value: string | null | undefined): string {
  if (!value) return '';
  const d = value.replace(/[\s()-]/g, '');
  const m = /^\+63(\d+)$/.exec(d);
  if (!m) return value;
  const n = m[1];
  if (/^9\d{9}$/.test(n)) return `0${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
  if (/^2\d{8}$/.test(n)) return `(02) ${n.slice(1, 5)}-${n.slice(5)}`;
  if (/^[3-8]\d{8}$/.test(n)) return `(0${n.slice(0, 2)}) ${n.slice(2, 5)}-${n.slice(5)}`;
  return value;
}

/**
 * The other way round, before a number is sent: staff write "0917 123 4567", "639171234567" or "(056) 578-2035", and
 * the contact list keeps +63…. A short hotline, another country's number and anything unclear stay as they were typed.
 */
export function storedPhone(value: string | null): string | null {
  const d = (value ?? '').replace(/[\s().-]/g, '');
  const n = /^(?:0|63)(9\d{9}|2\d{8}|[3-8]\d{8})$/.exec(d)?.[1];
  return n ? '+63' + n : value;
}

/**
 * The link that calls the number written in a line of text: "0917 123 4567", "+63 56 578 2035", "(056) 578-2035, captain".
 * None when the text holds no number, or more than one: then the person reads the line and picks.
 */
export function callLink(text: string | null | undefined): string | null {
  const found = (text ?? '').match(/\+?\d[\d\s().-]{5,}\d/g) ?? [];
  if (found.length !== 1) return null;
  const digits = found[0].replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 12) return null;
  return 'tel:' + (found[0].startsWith('+') ? '+' : '') + digits;
}

/** The digits of every number in a text, each in its local form: "+63 917 123 4567" and "0917-123-4567" read the same. */
const localDigits = (text: string) =>
  text
    .replace(/\+63/g, '0')
    .replace(/\D/g, '')
    .replace(/^63(?=\d{9,10}$)/, '0');

/** Whether a list's search box holds a number written in the text, with or without its spaces, dashes or +63. */
export const phoneHas = (text: string | null | undefined, query: string) => {
  const typed = query.trim();
  const q = /^[+(\d][\d\s().-]*$/.test(typed) ? localDigits(typed) : '';
  return !!q && localDigits(text ?? '').includes(q);
};
