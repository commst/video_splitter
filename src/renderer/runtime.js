// A small template renderer. The screen is the <template> in index.html, the same markup as the design
// mockup: {{path}} looks a value up in renderVals(), <sc-if> branches and <sc-for> repeats.
const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g, WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
const get = (scope, path) => {
  if (path === 'true') return true;
  if (path === 'false') return false;
  return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
};
const value = (text, scope) => { const m = WHOLE.exec(text); return m ? get(scope, m[1]) : text.replace(HOLE, (_, p) => get(scope, p) ?? ''); };

export class Logic {
  constructor(props) { this.props = props; this.state = {}; }
  setState(change) {
    const old = this.state, next = typeof change === 'function' ? change(old) : change;
    this.state = { ...old, ...next };
    this._draw?.(old);
  }
  forceUpdate() { this._draw?.(this.state); }
}

// Template nodes -> a flat list of { tpl, scope } or text, with branches and loops resolved.
function expand(nodes, scope, out = []) {
  for (const n of nodes) {
    const tag = n.localName;
    if (n.nodeType === 3) out.push({ tpl: n, text: n.data.replace(HOLE, (_, p) => get(scope, p) ?? '') });
    else if (n.nodeType !== 1) continue;
    else if (tag === 'sc-if') { if (value(n.getAttribute('value'), scope)) expand(n.childNodes, scope, out); }
    else if (tag === 'sc-for') (value(n.getAttribute('list'), scope) || []).forEach((x, i) => expand(n.childNodes, { ...scope, [n.getAttribute('as')]: x, $index: i }, out));
    else out.push({ tpl: n, scope });
  }
  return out;
}

function attributes(el, tpl, scope) {
  const on = (el._on ??= {});
  let late = null;
  for (const { name, value: raw } of tpl.attributes) {
    const v = value(raw, scope);
    if (name === 'ref') { if (el._ref !== v) { el._ref = v; v?.(el); } }
    else if (/^on[a-z]/.test(name)) {
      let type = name.slice(2);
      if (type === 'change' && el.type !== 'checkbox' && el.localName !== 'select') type = 'input';
      if (!on[type]) el.addEventListener(type, (e) => on[type]?.(e));
      on[type] = v;
    }
    else if (name === 'checked') { if (el.checked !== !!v) el.checked = !!v; }
    else if (name === 'value' && 'value' in el && el.localName !== 'option') late = String(v ?? '');
    else if (name === 'disabled') el.disabled = !!v;
    else if (el.getAttribute(name) !== String(v ?? '')) el.setAttribute(name, v ?? '');
  }
  return late;
}

function patch(parent, list) {
  list.forEach((item, i) => {
    let el = parent.childNodes[i];
    if (!el || el._tpl !== item.tpl) {
      const fresh = item.tpl.cloneNode(false);
      for (const a of [...(fresh.attributes ?? [])]) if (/^on[a-z]|^ref$/.test(a.name) || a.value.includes('{{')) fresh.removeAttribute(a.name);
      fresh._tpl = item.tpl;
      el ? parent.replaceChild(fresh, el) : parent.appendChild(fresh);
      el = fresh;
    }
    if (item.text != null) { if (el.data !== item.text) el.data = item.text; return; }
    const late = attributes(el, item.tpl, item.scope);
    patch(el, expand(item.tpl.childNodes, item.scope));
    if (late != null && el.value !== late) el.value = late;
  });
  while (parent.childNodes.length > list.length) parent.lastChild.remove();
}

export function mount(template, Component, host) {
  const app = new Component({}), nodes = template.content.childNodes;
  let busy = false, first = null;
  const draw = () => { busy = true; try { patch(host, expand(nodes, app.renderVals())); } finally { busy = false; } };
  // A change made while drawing is drawn right after, as one step.
  app._draw = (old) => {
    if (busy) { first ??= old; return; }
    draw();
    app.componentDidUpdate?.(app.props, old);
    if (first) { const o = first; first = null; app._draw(o); }
  };
  draw();
  app.componentDidMount?.();
  return app;
}
