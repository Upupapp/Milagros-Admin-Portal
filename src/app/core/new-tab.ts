/**
 * Opens a URL in a new tab with `noopener noreferrer`, through a temporary link. Never `window.open('', …)` with an
 * opener: a tab opened that way gets a copy of this tab's sessionStorage, which holds the session tokens
 * (`milagros-admin.api-session.v1`), and the copy outlives sign-out. Setting `opener = null` afterwards is too late:
 * the copy is made when the tab opens. With `noopener` the browser gives no handle back, so whether a pop-up blocker
 * stopped it cannot be known; callers say so instead of claiming the tab opened.
 */
export function openInNewTab(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * False only when the browser says the click's activation has run out (after a slow read, a new tab would be
 * blocked); unknown counts as active.
 */
export function activationLeft(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
  return !ua || ua.isActive;
}
