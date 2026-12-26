// 시안(.dc.html)을 브라우저에서 바로 열기 위한 작은 실행기입니다. 화면 내용은 각 .dc.html 파일에 있습니다.
(() => {
  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g, WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;
  const get = (scope, path) => {
    if (path === 'true') return true;
    if (path === 'false') return false;
    return path.split('.').reduce((o, k) => (o == null ? undefined : o[k]), scope);
  };
  const value = (text, scope) => { const m = WHOLE.exec(text); return m ? get(scope, m[1]) : text.replace(HOLE, (_, p) => get(scope, p) ?? ''); };

  window.DCLogic = class {
    constructor(props) { this.props = props; this.state = {}; }
    setState(change) {
      const old = this.state, next = typeof change === 'function' ? change(old) : change;
      this.state = { ...old, ...next };
      this._draw?.(old);
    }
    forceUpdate() { this._draw?.(this.state); }
  };

  // Template nodes -> a flat list of { tpl, scope } or text, with branches and loops resolved.
  function expand(nodes, scope, out = []) {
    for (const n of nodes) {
      const tag = n.localName;
      if (n.nodeType === 3) out.push({ tpl: n, text: n.data.replace(HOLE, (_, p) => get(scope, p) ?? '') });
      else if (n.nodeType !== 1 || tag === 'helmet') continue;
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
      if (item.tpl.localName === 'dc-import') { if (!el._app) el._app = load(item.tpl, item.scope, el); return; }
      const late = attributes(el, item.tpl, item.scope);
      patch(el, expand(item.tpl.childNodes, item.scope));
      if (late != null && el.value !== late) el.value = late;
    });
    while (parent.childNodes.length > list.length) parent.lastChild.remove();
  }

  function start(doc, props, host) {
    const source = doc.querySelector('x-dc'), code = doc.querySelector('script[data-dc-script]').textContent;
    for (const n of source.querySelectorAll('helmet > *')) document.head.append(document.importNode(n, true));
    const Component = new Function('DCLogic', code + '\nreturn Component;')(window.DCLogic);
    const app = new Component(props), root = document.importNode(source, true);
    let busy = false, again = null;
    app._draw = (old) => {
      if (busy) { again ??= old; return; }
      busy = true;
      patch(host, expand(root.childNodes, app.renderVals()));
      busy = false;
      app.componentDidUpdate?.(app.props, old);
      if (again) { const o = again; again = null; app._draw(o); }
    };
    busy = true; patch(host, expand(root.childNodes, app.renderVals())); busy = false;
    app.componentDidMount?.();
    return app;
  }

  async function load(tpl, scope, host) {
    const props = {};
    for (const a of tpl.attributes) if (a.name !== 'name' && a.name !== 'hint-size') props[a.name] = value(a.value, scope);
    const file = tpl.getAttribute('name') + '.dc.html';
    // 더블클릭으로 연 파일은 다른 파일을 읽을 수 없으므로 그 파일로 바로 이동합니다.
    if (location.protocol === 'file:') return location.replace(file + '?' + new URLSearchParams(props));
    const text = await (await fetch(file)).text();
    return start(new DOMParser().parseFromString(text, 'text/html'), props, host);
  }

  addEventListener('DOMContentLoaded', () => {
    const source = document.querySelector('x-dc');
    if (!source) return;
    const doc = document.implementation.createHTMLDocument('');
    doc.body.append(doc.importNode(source, true), doc.importNode(document.querySelector('script[data-dc-script]'), true));
    const host = document.createElement('div');
    source.replaceWith(host);
    start(doc, Object.fromEntries(new URLSearchParams(location.search)), host);
  });
})();
