// The page's shell: one generic controller. It knows no product action. It puts on the page the HTML
// that the server rendered for the cards and for the drawer, and it carries out what the attributes of
// a card ask. It builds no HTML from data: what comes from the server goes in as text, never as markup.
import { createRedraw, fieldsOf } from "./dom.js";

/** Changes that come closer together than this are one load of the state; a toast stays this long. */
const LOAD_DELAY_MS = 100;
const TOAST_MS = 5000;

/** A path of this page alone begins with a single slash, so it names no other host: the token travels with a POST. */
const onOrigin = (path) => typeof path === "string" && /^\/(?![/\\])/.test(path);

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
  const { document, token, tokenHeader } = env;
  const later = env.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const ask = env.confirm ?? ((text) => confirm(text));
  const byId = (id) => document.getElementById(id);
  const { refill, pointerDown, pointerUp } = createRedraw(document, later);
  /** An element made by hand, which is the shell's only way: no data ever becomes markup. */
  const make = (tag, className, text) => {
    const element = document.createElement(tag);
    element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  };

  /** The section of each card, by id. A render reuses them. */
  const sections = new Map();
  /** The POSTs being sent, by path: a second press on the same path waits for the first answer. */
  const sending = new Set();
  let open = false;
  let loadTimer = null;
  /** The load of the state that runs, and whether another was asked for meanwhile. */
  let running = null;
  let pending = false;
  /** The path the drawer shows, null while it is closed; and what drops the answer of an older ask of it. */
  let drawerPath = null;
  let drawerAsk = 0;
  /** The area a copy by hand selects its text in. It goes at the next click anywhere. */
  let handCopy = null;

  /** One line among the toasts, gone after five seconds. The same line as the newest one is not said twice. */
  function toast(text, error = false) {
    if (byId("toasts").lastElementChild?.textContent === text) return;
    const line = make("div", error ? "toast error" : "toast", text);
    byId("toasts").appendChild(line);
    later(() => line.remove(), TOAST_MS);
  }

  /** Calls the fetch it was given: the JSON of an answer, or the error the server names — in a status that is not ok, or in `ok: false` — or a server that cannot be reached. */
  async function request(path, init) {
    const answer = await env.fetch(path, init).catch((error) => Promise.reject(new Error(`the server cannot be reached: ${error.message}`)));
    const body = await answer.json().catch(() => ({}));
    if (answer.ok && body?.ok !== false) return body;
    const error = typeof body?.error === "string" ? body.error : `the server answered ${answer.status} to ${path}`;
    // The server gives a new token at every start, and a page left open from before sends the old one.
    const stale = answer.status === 403 && /token/i.test(error);
    throw new Error(stale ? `${error}. Reload the page: the server gives a new token at every start` : error);
  }

  /** A GET asks for JSON; every POST carries the token in the header the page was given. */
  const get = (path) => request(path, { headers: { Accept: "application/json" } });
  const post = (path, body) => request(path, { method: "POST", headers: { [tokenHeader]: token, "Content-Type": "application/json" }, body: JSON.stringify(body) });

  /** Puts a text on the clipboard. When the browser kept it, the text is selected for a copy by hand. */
  async function copy(text) {
    // A write may be refused: the page is not a secure context, or the browser allows none outside a click.
    if (typeof env.clipboard?.writeText === "function" && (await env.clipboard.writeText(text).then(() => true, () => false))) return;
    handCopy?.remove();
    const area = (handCopy = make("textarea", "hand-copy"));
    area.setAttribute("readonly", "");
    area.value = text;
    document.body.appendChild(area);
    area.select();
    toast("Not copied: the text is selected, copy it by hand", true);
  }

  /** The value at a dotted path of an answer, copied. Says whether there was one: the toast of a card speaks for what was asked, so a line says when there was nothing. */
  async function copyAt(answer, path) {
    const value = path.split(".").reduce((node, key) => (node == null ? node : node[key]), answer);
    const there = value != null;
    if (there) await copy(typeof value === "string" ? value : JSON.stringify(value));
    else toast(`Nothing to copy: the answer has nothing at "${path}"`, true);
    return there;
  }

  /** The cards, in ascending `order` then by id, and the header. */
  function render(state) {
    byId("company").textContent = String(state.company?.name ?? "");
    const status = String(state.health?.status ?? "");
    const health = byId("health");
    health.textContent = status;
    health.className = ["ok", "warning", "problem"].includes(status) ? status : "";
    const seen = new Set();
    const wanted = [];
    for (const card of [...(state.cards ?? [])].sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
      if (!card || seen.has(card.id)) continue;
      seen.add(card.id);
      let section = sections.get(card.id);
      const title = String(card.title ?? "");
      if (!section) {
        section = make("section", "card");
        section.setAttribute("data-card", String(card.id));
        section.append(make("h2", "", title), make("div", "card-body"));
        sections.set(card.id, section);
      }
      const [head, body] = section.children;
      head.textContent = title;
      refill(body, String(card.html ?? ""));
      wanted.push(section);
    }
    for (const [id, section] of sections) if (!seen.has(id)) { section.remove(); sections.delete(id); }
    const cardsBox = byId("cards");
    // A section is moved only where the page's order differs from the cards': a move takes the focus from a field in it.
    wanted.forEach((section, index) => {
      if (cardsBox.children[index] !== section) cardsBox.insertBefore(section, cardsBox.children[index] ?? null);
    });
  }

  /** The drawer's path, asked for and shown: nothing while the drawer is closed. An answer that comes after a newer ask, or after the drawer was closed, is dropped. */
  async function reloadDrawer() {
    const path = drawerPath;
    const asked = ++drawerAsk;
    if (path === null) return;
    let item;
    try {
      item = await get(path);
    } catch (error) {
      return toast(error.message, true);
    }
    if (asked !== drawerAsk) return;
    byId("drawer-title").textContent = String(item.title ?? "");
    refill(byId("drawer-body"), String(item.html ?? ""));
    byId("drawer").hidden = false;
  }

  /** GET /api/state, then render, then the open drawer. A load asked for while one runs follows it, and whoever asked waits for both. Nothing is thrown: the page keeps what it has and says what went wrong. */
  function load() {
    if (running) {
      pending = true;
      return running;
    }
    running = (async () => {
      do {
        pending = false;
        try {
          render(await get("/api/state"));
          await reloadDrawer();
        } catch (error) {
          // While the stream is down the header already says so: a line for every change would cover the page.
          if (open) toast(`The state could not be loaded: ${error.message}`, true);
        }
      } while (pending);
    })().finally(() => (running = null));
    return running;
  }

  /** One load for all the changes that came in `LOAD_DELAY_MS`. */
  function loadSoon() {
    if (loadTimer === null) loadTimer = later(() => (loadTimer = null, void load()), LOAD_DELAY_MS);
  }

  /** The live stream says that something changed; the state is asked for then, and nothing polls. After a break the browser joins again by itself. */
  function connect() {
    // The header says whether the stream is open.
    const say = (live) => {
      open = live;
      const connection = byId("connection");
      connection.className = connection.textContent = live ? "live" : "reconnecting";
    };
    const mine = new env.EventSource("/api/stream");
    mine.onopen = () => {
      say(true);
      loadSoon(); // What changed while the stream was down is unknown.
    };
    mine.addEventListener("change", loadSoon);
    mine.onerror = () => say(false);
  }

  /** What one click, or one submit, asks of the server. `form` is the form whose fields are sent; else the body is what `data-body` declares. */
  async function act(element, form = element.tagName === "FORM" ? element : undefined) {
    const path = element.getAttribute("data-post") ?? "";
    const confirming = element.getAttribute("data-confirm");
    if (confirming !== null && !ask(confirming)) return;
    if (!onOrigin(path)) return toast(`"${path}" is not a path of this page: nothing was sent`, true);
    if (sending.has(path)) return;
    sending.add(path);
    try {
      const answer = await post(path, form ? fieldsOf(form) : JSON.parse(element.getAttribute("data-body") ?? "{}"));
      const copyPath = element.getAttribute("data-copy-path");
      const said = (copyPath === null || (await copyAt(answer, copyPath))) ? element.getAttribute("data-toast") : null;
      if (said !== null) toast(said);
      // What was sent is let go of: what is saved is on its way in the state.
      form?.reset();
      await load();
    } catch (error) {
      toast(error instanceof SyntaxError ? `the data-body of "${path}" is not JSON: ${error.message}` : error.message, true);
    }
    sending.delete(path);
  }

  /** GETs the path and fills the drawer with what it answers. */
  async function openDrawer(path) {
    if (!onOrigin(path)) return toast(`"${path}" is not a path of this page: nothing was asked`, true);
    drawerPath = path;
    await reloadDrawer();
  }

  /** Empties the drawer and hides it. */
  function closeDrawer() {
    drawerAsk += 1;
    drawerPath = null;
    byId("drawer-title").textContent = "";
    refill(byId("drawer-body"), "");
    byId("drawer").hidden = true;
  }

  /** A click anywhere first takes away the area a copy by hand selected. Then the nearest element that asks something gets its ask, and nothing behind it. */
  function onClick(event) {
    handCopy?.remove();
    handCopy = null;
    for (let el = event.target; el && el.hasAttribute; el = el.parentNode) {
      if (el.hasAttribute("data-copy-text")) {
        event.preventDefault();
        return void copy(el.getAttribute("data-copy-text"));
      }
      if (el.hasAttribute("data-drawer")) {
        event.preventDefault();
        return void openDrawer(el.getAttribute("data-drawer"));
      }
      // A form acts at its submit, never at a click inside it: a press on a submit button submits once.
      if (el.tagName === "FORM") return;
      if (el.hasAttribute("data-close")) return closeDrawer();
      if (el.hasAttribute("data-post")) {
        event.preventDefault();
        return void act(el);
      }
    }
  }

  function onSubmit(event) {
    const el = event.target.closest("[data-post]");
    // The browser would load the form's address as a page: the POST is the shell's.
    if (!el) return;
    event.preventDefault();
    void act(el, event.target);
  }

  /** Loads the state and opens the stream. */
  function start() {
    void load();
    connect();
  }

  document.addEventListener("click", onClick);
  document.addEventListener("submit", onSubmit);
  // The pointer is told to the page's DOM, which holds a block as it is while a pointer is down in it.
  document.addEventListener("pointerdown", (event) => pointerDown(event.target));
  for (const type of ["pointerup", "pointercancel"]) document.addEventListener(type, pointerUp);

  /** The shell. `connected()` says whether the stream is open. */
  return { start, load, render, act, openDrawer, closeDrawer, connected: () => open };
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
