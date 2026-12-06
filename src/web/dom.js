// What the shell needs of the page's own DOM, and nothing of a product: what a form sends, and
// putting the html that the server rendered into a block while the operator keeps their place in
// it, because the page is redrawn at every change. Nothing here builds HTML from data.

/** What tells an element of a card from every other through a redraw: its id, what it posts with the body it declares, or the drawer it opens. A form is known by what it posts. */
function keyOf(element) {
  if (element.id) return `id ${element.id}`;
  if (element.hasAttribute("data-post")) return `post ${element.getAttribute("data-post")} ${element.getAttribute("data-body") ?? ""}`;
  return element.hasAttribute("data-drawer") ? `drawer ${element.getAttribute("data-drawer")}` : null;
}

/** Whether two controls are the same field: of one kind, one type and one name; and of what is ticked — a radio, a checkbox — of one value, as a checkbox over a hidden text of its name is not the same field. Two buttons nobody named are told apart by what they say. */
function sameField(a, b) {
  if (a.tagName !== b.tagName || a.type !== b.type || a.name !== b.name) return false;
  if (b.tagName === "BUTTON") return a.textContent === b.textContent;
  return b.type === "radio" || b.type === "checkbox" ? a.value === b.value : true;
}

/** What a control carries: a text, a number, a checkbox, a radio, a select, or nothing that is sent. */
function typeOf(control) {
  if (control.tagName === "SELECT") return "select";
  if (control.tagName === "TEXTAREA") return "text";
  const type = control.tagName === "INPUT" ? String(control.type).toLowerCase() : "skip";
  if (type === "checkbox" || type === "radio") return type;
  if (type === "number" || type === "range") return "number";
  return ["button", "submit", "reset", "file", "image", "skip"].includes(type) ? "skip" : "text";
}

/** The value a control holds: what was written or chosen in it, or whether it is ticked. Of a select, whether each option is chosen. `defaults` reads what its markup came with. */
function valueOf(control, defaults = false) {
  const read = (object, property) => object[defaults ? "default" + property : property.toLowerCase()];
  const type = typeOf(control);
  if (type === "select") return [...control.options].map((option) => read(option, "Selected"));
  return read(control, type === "checkbox" || type === "radio" ? "Checked" : "Value");
}

/** Gives a control back a value `valueOf` took. */
function putValue(control, value) {
  if (typeOf(control) === "select") [...control.options].forEach((option, at) => (option.selected = value[at]));
  else if (typeof value === "boolean") control.checked = value;
  else control.value = value;
}

/** What a form sends: its fields by name. A text is a string, a number a number, a checkbox a boolean and a `select` with `multiple` an array of strings; an empty text is left out. A name that more than one field answers for sends the last. */
export function fieldsOf(form) {
  const body = {};
  for (const control of form.elements) {
    const { name } = control;
    if (!name || control.disabled) continue;
    const type = typeOf(control);
    const value = String(control.value ?? "");
    if (type === "select" && control.multiple) body[name] = [...control.selectedOptions].map((option) => option.value);
    else if (type === "checkbox") body[name] = control.checked;
    else if (type === "radio" && control.checked) body[name] = value;
    else if (type === "number" && value.trim() !== "" && Number.isFinite(Number(value))) body[name] = Number(value);
    else if ((type === "text" || type === "select") && value !== "") body[name] = value;
  }
  return body;
}

/**
 * Makes, for one page, what puts new html in a block and keeps the operator's place in it.
 * @param {Document} document
 * @param {typeof setTimeout} setTimeout
 */
export function createRedraw(document, setTimeout) {
  const all = (block, selector) => [...block.querySelectorAll(selector)];
  /** The html a block last received. A block is rewritten only when its html changed, so that what is open in it stays. */
  const shown = new WeakMap();
  /** The press that is on, if one is: the element it went down on, and the html held back for its block. A block is not rewritten under a press. */
  let press = null;

  /** What tells a form from every other through a redraw: its id or what it posts, and where more than one says the same, its rank among those. So a draft typed in one of several forms that post the same comes back in that one, not in the first. */
  const formKey = (block, form) => {
    const key = keyOf(form);
    const alike = all(block, "form").filter((one) => keyOf(one) === key);
    return `${key ?? "form"} ${alike.indexOf(form)}`;
  };
  /** After a redraw: the field a draft or the focus belonged to, in the form that posts the same. */
  const locate = (block, key, control) => {
    const form = all(block, "form").find((one) => formKey(block, one) === key);
    return (form && [...form.elements].find((one) => sameField(one, control))) ?? null;
  };
  /** Where an element is in its block: the chain of its tag, its class and its rank among its like siblings, from the block down. What is around it may change; its place holds. */
  const placeOf = (block, element) => {
    if (element === block) return "";
    const rank = [...element.parentNode.children].filter((one) => one.tagName === element.tagName && one.className === element.className).indexOf(element);
    return `${placeOf(block, element.parentNode)}/${element.tagName}.${element.className}:${rank}`;
  };
  /** What the operator typed in the forms of a block and did not send: every field whose value is not the one its markup came with. */
  const draftsOf = (block) =>
    [...block.querySelectorAll("form")].flatMap((form) =>
      [...form.elements]
        .filter((control) => typeOf(control) !== "skip" && JSON.stringify(valueOf(control)) !== JSON.stringify(valueOf(control, true)))
        .map((control) => ({ key: formKey(block, form), control, value: valueOf(control) })),
    );

  /**
   * Puts in a block the html the server rendered for it. The block is left alone while its html is
   * the same. Else it is rewritten, and the operator keeps their place in it: what was typed and not
   * sent, the scroll of its boxes, and the focus.
   */
  function refill(block, html) {
    if (shown.get(block) === html) return;
    // Under a press a block stays as it is: rewritten between the press and its release, it takes the click from under the pointer.
    if (press && block.contains(press.target)) return void (press.html = [block, html]);
    // All of this is read before the rewrite: a control taken out of the page owns no form any more.
    const typed = draftsOf(block);
    const placed = () => new Map(all(block, "*").map((el) => [placeOf(block, el), el]));
    const scrolled = [...placed()].filter(([, el]) => el.scrollTop || el.scrollLeft).map(([place, el]) => [place, el.scrollTop, el.scrollLeft]);
    const active = document.activeElement;
    const focus = active && block.contains(active) ? active : null;
    // The focus goes back to what surely is the same after the redraw: a control of a form by the form and what tells it, anything else by its key.
    const field = focus && focus.form;
    const key = focus && (field ? formKey(block, field) : keyOf(focus));
    block.innerHTML = html;
    shown.set(block, html);
    for (const [place, top, left] of scrolled) Object.assign(placed().get(place) ?? {}, { scrollTop: top, scrollLeft: left });
    for (const { key, control, value } of typed) {
      const now = locate(block, key, control);
      if (now) putValue(now, value);
    }
    const again = key == null ? null : field ? locate(block, key, focus) : all(block, "[id], [data-post], [data-drawer]").find((one) => keyOf(one) === key);
    again?.focus({ preventScroll: true });
    if (again && typeof focus.selectionStart === "number") again.setSelectionRange?.(focus.selectionStart, focus.selectionEnd);
  }

  /** A pointer went down on an element. A press that was on and never ended is over. */
  function pointerDown(target) {
    pointerUp();
    press = { target, html: null };
  }

  /** The press is over: what was held back for its block is written a moment later, once the click of the press has reached the page. */
  function pointerUp() {
    const over = press;
    press = null;
    if (over?.html) setTimeout(() => refill(...over.html), 0);
  }

  /** `refill(block, html)` puts new html in a block; `pointerDown(target)` and `pointerUp()` tell it where the pointer is. */
  return { refill, pointerDown, pointerUp };
}
