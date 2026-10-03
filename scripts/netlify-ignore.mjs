// Netlify build-skip. Exit 0 CANCELS the build; any other exit runs it.
// The default is to BUILD: a wrongly skipped build means a fix that never ships.
import { execSync } from 'node:child_process';

/** Paths that cannot change the built site. Everything else builds. */
export const SKIPPABLE = [/^README\.md$/, /^CLAUDE\.md$/, /^PENDING\.md$/, /^docs\//, /^\.gitignore$/];

/** True only with positive proof that every changed path is skippable. */
export function canSkip(paths) {
  if (!Array.isArray(paths) || paths.length === 0) return false; // an empty or unreadable diff builds
  return paths.every((p) => SKIPPABLE.some((re) => re.test(p)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let skip = false;
  try {
    const from = process.env.CACHED_COMMIT_REF;
    const to = process.env.COMMIT_REF;
    if (from && to && from !== to) {
      const out = execSync(`git diff --name-only ${from} ${to}`, { encoding: 'utf8' });
      skip = canSkip(out.split('\n').filter(Boolean));
    }
  } catch {
    skip = false;
  }
  console.log(skip ? 'netlify-ignore: only docs changed, skipping the build' : 'netlify-ignore: building');
  process.exit(skip ? 0 : 1);
}
