// Not built yet: web-shell. The signature is the contract's (docs/ARCHITECTURE.md, section 7.2);
// the builder of the area writes the shell.

/**
 * @param {object} env
 * @param {Document} env.document
 * @param {typeof fetch} env.fetch
 * @param {typeof EventSource} env.EventSource
 * @param {string} env.token          the token, read from the page's meta tag
 * @param {string} env.tokenHeader    the name of its header, read from the page's meta tag
 * @param {(text: string) => boolean} [env.confirm]     the page's own `confirm` when left out
 * @param {{ writeText(text: string): Promise<void> }} [env.clipboard]  none when left out, and none on a page that is not a secure context
 * @param {typeof setTimeout} [env.setTimeout]          the page's own `setTimeout` when left out
 */
export function createShell(env) {
  // start(): void                      loads the state and opens the stream
  // load(): Promise<void>              GET /api/state, then render
  // render(state): void                the cards, the header, the drawer
  // act(element): Promise<void>        what one click, or one submit, asks
  // openDrawer(path): Promise<void>    GET the path, fill the drawer
  // closeDrawer(): void                empty and hide it
  // connected(): boolean               whether the stream is open
  throw new Error('not built yet: web-shell');
}

if (typeof document !== "undefined") {
  const meta = (name) => document.querySelector(`meta[name="${name}"]`).content;
  createShell({
    document,
    fetch: (url, init) => fetch(url, init),
    EventSource,
    token: meta("foreman-token"),
    tokenHeader: meta("foreman-token-header"),
    clipboard: navigator.clipboard,
  }).start();
}
