/* Bocado — contador de calorías y macros con análisis de fotos por IA.
 * Los datos se guardan solo en el dispositivo (localStorage).
 * Las fotos se envían a api/analyze para estimarlas y no se guardan.
 */
'use strict';

(() => {
  const CONFIG = {
    appName: 'Bocado',
    apiUrl: 'api/analyze',
    foodUrl: 'api/food',
    planUrl: 'api/plan',
    bodyUrl: 'api/body',
    storageKey: 'bocado.v1',
    maxImageSide: 1280,
    jpegQuality: 0.82,
    requestTimeoutMs: 60000,
    maxRecents: 12,
  };

  const MEALS = [
    { id: 'desayuno', label: 'Desayuno', icon: '☕' },
    { id: 'almuerzo', label: 'Almuerzo', icon: '🍽️' },
    { id: 'merienda', label: 'Merienda', icon: '🧉' },
    { id: 'cena', label: 'Cena', icon: '🌙' },
    { id: 'snack', label: 'Snacks', icon: '🍎' },
  ];
  const ACTIVITY = [
    { id: 'sedentario', label: 'Sedentario', hint: 'Poco o nada de ejercicio', f: 1.2 },
    { id: 'ligero', label: 'Ligero', hint: '1–3 días por semana', f: 1.375 },
    { id: 'moderado', label: 'Moderado', hint: '3–5 días por semana', f: 1.55 },
    { id: 'alto', label: 'Alto', hint: '6–7 días por semana', f: 1.725 },
  ];
  const GOALS = [
    { id: 'bajar', label: 'Bajar' },
    { id: 'mantener', label: 'Mantener' },
    { id: 'subir', label: 'Subir' },
  ];
  // Composición corporal: clave local, campo de api/body, etiqueta, unidad, rango válido
  const BODY = [
    { k: 'kg', api: 'peso_kg', label: 'Peso', unit: 'kg', lo: 30, hi: 300 },
    { k: 'fat', api: 'grasa_pct', label: 'Grasa corporal', unit: '%', lo: 2, hi: 75 },
    { k: 'fatKg', api: 'masa_grasa_kg', label: 'Masa grasa', unit: 'kg', lo: 1, hi: 200 },
    { k: 'lean', api: 'masa_magra_kg', label: 'Masa magra (sin grasa)', unit: 'kg', lo: 20, hi: 200 },
    { k: 'muscle', api: 'masa_muscular_kg', label: 'Masa muscular', unit: 'kg', lo: 10, hi: 150 },
    { k: 'water', api: 'agua_pct', label: 'Agua corporal', unit: '%', lo: 20, hi: 80 },
    { k: 'bone', api: 'masa_osea_kg', label: 'Masa ósea', unit: 'kg', lo: 0.5, hi: 10 },
    { k: 'protein', api: 'proteina_pct', label: 'Proteína', unit: '%', lo: 5, hi: 40 },
    { k: 'visceral', api: 'grasa_visceral', label: 'Grasa visceral', unit: '', lo: 1, hi: 60 },
    { k: 'bmi', api: 'imc', label: 'IMC', unit: '', lo: 10, hi: 80 },
    { k: 'bmr', api: 'metabolismo_basal_kcal', label: 'Metabolismo basal', unit: 'kcal', lo: 600, hi: 5000 },
  ];

  /* ---------------- Utilidades ---------------- */
  const $app = document.getElementById('app');
  const $sheetRoot = document.getElementById('sheet-root');
  const $toast = document.getElementById('toast');
  const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 });
  const fmt = (n) => nf.format(Math.round(Number(n) || 0));
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const num = (v, lo = 0, hi = 99999) => {
    const n = parseFloat(String(v).replace(',', '.'));
    return Number.isFinite(n) ? clamp(n, lo, hi) : 0;
  };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /** Crea elementos sin innerHTML (evita XSS con textos de la IA o importados). */
  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k in el && typeof v !== 'string') el[k] = v;
        else el.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function svg(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v));
    return el;
  }

  let toastTimer;
  function toast(msg, ms = 2600) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), ms);
  }

  const pad = (n) => String(n).padStart(2, '0');
  const dateKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const todayKey = () => dateKey(new Date());
  function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
  function shiftKey(k, days) { const d = parseKey(k); d.setDate(d.getDate() + days); return dateKey(d); }
  function dateLabel(k) {
    const t = todayKey();
    if (k === t) return 'Hoy';
    if (k === shiftKey(t, -1)) return 'Ayer';
    const s = parseKey(k).toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' });
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  function mealByTime() {
    const hr = new Date().getHours();
    if (hr < 11) return 'desayuno';
    if (hr < 15) return 'almuerzo';
    if (hr < 19) return 'merienda';
    if (hr < 23) return 'cena';
    return 'snack';
  }

  /* ---------------- Estado y almacenamiento ---------------- */
  let storageOk = true;
  const emptyState = () => ({ v: 1, profile: null, targets: null, days: {}, recents: [], weights: [], water: {}, fast: { start: null, goal: 16, log: [] }, plan: null, body: [] });
  const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
  function load() {
    try {
      const raw = localStorage.getItem(CONFIG.storageKey);
      if (!raw) return emptyState();
      return sanitizeState(JSON.parse(raw));
    } catch (e) {
      storageOk = false;
      return emptyState();
    }
  }
  function save() {
    try {
      localStorage.setItem(CONFIG.storageKey, JSON.stringify(state));
      storageOk = true;
    } catch (e) {
      if (storageOk) toast('No se pudo guardar en este dispositivo (¿modo privado o sin espacio?).', 4000);
      storageOk = false;
    }
  }
  function cleanItem(it) {
    if (!it || typeof it !== 'object') return null;
    const name = String(it.name || '').trim().slice(0, 80);
    if (!name) return null;
    return {
      id: typeof it.id === 'string' ? it.id.slice(0, 40) : uid(),
      meal: MEALS.some((m) => m.id === it.meal) ? it.meal : 'snack',
      name,
      portion: String(it.portion || '').slice(0, 60),
      kcal: num(it.kcal, 0, 5000),
      p: num(it.p, 0, 500),
      c: num(it.c, 0, 800),
      f: num(it.f, 0, 400),
      src: ['foto', 'texto', 'manual', 'reciente', 'codigo', 'plan'].includes(it.src) ? it.src : 'manual',
      ts: Number.isFinite(it.ts) ? it.ts : Date.now(),
    };
  }
  /** Valida datos cargados o importados para que un archivo manipulado no rompa la app. */
  function sanitizeState(s) {
    const out = emptyState();
    if (!s || typeof s !== 'object') return out;
    if (s.profile && typeof s.profile === 'object') {
      const p = s.profile;
      out.profile = {
        sex: ['m', 'f', 'x'].includes(p.sex) ? p.sex : 'x',
        age: num(p.age, 18, 100),
        height: num(p.height, 120, 230),
        weight: num(p.weight, 30, 300),
        activity: ACTIVITY.some((a) => a.id === p.activity) ? p.activity : 'ligero',
        goal: GOALS.some((g) => g.id === p.goal) ? p.goal : 'mantener',
        lean: num(p.lean, 0, 200) >= 20 ? Math.round(num(p.lean, 20, 200) * 10) / 10 : null,
        useLean: !!p.useLean,
      };
    }
    if (s.targets && typeof s.targets === 'object') {
      const t = s.targets;
      out.targets = { kcal: num(t.kcal, 800, 6000), p: num(t.p, 0, 500), c: num(t.c, 0, 900), f: num(t.f, 0, 400), manual: !!t.manual };
    }
    if (s.days && typeof s.days === 'object') {
      for (const [k, arr] of Object.entries(s.days)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !Array.isArray(arr)) continue;
        const items = arr.map(cleanItem).filter(Boolean).slice(0, 200);
        if (items.length) out.days[k] = items;
      }
    }
    if (Array.isArray(s.recents)) out.recents = s.recents.map(cleanItem).filter(Boolean).slice(0, CONFIG.maxRecents);
    if (Array.isArray(s.weights)) {
      const byDay = new Map();
      for (const w of s.weights) if (w && DAY_RE.test(w.d) && num(w.kg, 0, 300) >= 30) byDay.set(w.d, Math.round(num(w.kg, 30, 300) * 10) / 10);
      out.weights = [...byDay].sort((a, b) => (a[0] < b[0] ? -1 : 1)).slice(-730).map(([d, kg]) => ({ d, kg }));
    }
    if (s.water && typeof s.water === 'object') {
      for (const [k, v] of Object.entries(s.water)) if (DAY_RE.test(k) && num(v, 0, 10000) > 0) out.water[k] = Math.round(num(v, 0, 10000));
    }
    if (s.fast && typeof s.fast === 'object') {
      const f = s.fast, now = Date.now(), week = 7 * 864e5;
      out.fast = {
        start: Number.isFinite(f.start) && f.start <= now && f.start > now - week ? f.start : null,
        goal: [16, 18, 20].includes(f.goal) ? f.goal : 16,
        log: (Array.isArray(f.log) ? f.log : []).filter((x) => x && Number.isFinite(x.s) && Number.isFinite(x.e) && x.e > x.s && x.e - x.s < week).slice(-60).map((x) => ({ s: x.s, e: x.e })),
      };
    }
    if (s.plan && typeof s.plan === 'object' && Array.isArray(s.plan.meals)) {
      const pl = s.plan;
      const meals = pl.meals.slice(0, 6).map((m) => {
        const it = m && cleanItem({ ...m, src: 'plan', portion: '' });
        return it && { ...it, ingredients: (Array.isArray(m.ingredients) ? m.ingredients : []).slice(0, 12).map((x) => String(x).slice(0, 80)), steps: String(m.steps || '').slice(0, 400) };
      }).filter(Boolean);
      if (meals.length) out.plan = {
        d: DAY_RE.test(pl.d) ? pl.d : todayKey(),
        n: [3, 4, 5].includes(pl.n) ? pl.n : 4,
        prefs: String(pl.prefs || '').slice(0, 200),
        note: String(pl.note || '').slice(0, 240),
        meals,
        shopping: (Array.isArray(pl.shopping) ? pl.shopping : []).slice(0, 40).filter((x) => x && typeof x.t === 'string').map((x) => ({ t: x.t.slice(0, 80), done: !!x.done })),
      };
    }
    if (Array.isArray(s.body)) {
      const byDay = new Map();
      for (const e of s.body) {
        if (!e || !DAY_RE.test(e.d)) continue;
        const clean = { d: e.d };
        for (const f of BODY) { const v = parseFloat(e[f.k]); if (Number.isFinite(v) && v >= f.lo && v <= f.hi) clean[f.k] = Math.round(v * 10) / 10; }
        if (Object.keys(clean).length > 1) byDay.set(e.d, clean);
      }
      out.body = [...byDay.values()].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-730);
    }
    // Datos de antes de v1.3 (sin historial): el peso del perfil es el actual, así un peso con fecha vieja no lo pisa.
    if (out.profile && !Array.isArray(s.weights)) out.weights = [{ d: todayKey(), kg: out.profile.weight }];
    if (out.profile && !out.targets) out.targets = calcTargets(out.profile);
    return out;
  }

  let state = load();
  const ui = { tab: 'hoy', day: todayKey() };

  /* ---------------- Cálculo de metas ---------------- */
  /** Mifflin-St Jeor × actividad, con déficit/superávit moderado y pisos de seguridad. */
  function calcTargets(p) {
    const sexAdj = p.sex === 'm' ? 5 : p.sex === 'f' ? -161 : -78;
    // Con masa magra de la balanza y la opción activada: Katch-McArdle (no depende del sexo ni de la edad).
    const bmr = p.useLean && p.lean ? 370 + 21.6 * p.lean : 10 * p.weight + 6.25 * p.height - 5 * p.age + sexAdj;
    const tdee = bmr * (ACTIVITY.find((a) => a.id === p.activity) || ACTIVITY[1]).f;
    let kcal = tdee;
    if (p.goal === 'bajar') kcal = tdee - Math.min(500, tdee * 0.2);
    if (p.goal === 'subir') kcal = tdee + 300;
    const floor = p.sex === 'm' ? 1500 : p.sex === 'f' ? 1200 : 1350;
    kcal = Math.round(Math.max(kcal, floor) / 10) * 10;
    const hm = p.height / 100;
    const bmi = p.weight / (hm * hm);
    const refW = bmi > 30 ? 27 * hm * hm : p.weight; // evita sobrestimar proteína con IMC alto
    const pPerKg = p.goal === 'mantener' ? 1.3 : 1.6;
    const prot = Math.round(refW * pPerKg);
    const fat = Math.round((kcal * 0.28) / 9);
    const carb = Math.max(50, Math.round((kcal - prot * 4 - fat * 9) / 4));
    return { kcal, p: prot, c: carb, f: fat, manual: false };
  }

  function dayItems(k) { return state.days[k] || []; }
  function totals(items) {
    return items.reduce((a, it) => ({ kcal: a.kcal + it.kcal, p: a.p + it.p, c: a.c + it.c, f: a.f + it.f }), { kcal: 0, p: 0, c: 0, f: 0 });
  }
  function addItems(k, items) {
    const arr = state.days[k] ? state.days[k].slice() : [];
    for (const raw of items) {
      const it = cleanItem({ ...raw, id: uid(), ts: Date.now() });
      if (!it) continue;
      arr.push(it);
      pushRecent(it);
    }
    state.days[k] = arr;
    save();
  }
  function pushRecent(it) {
    const key = it.name.toLowerCase() + '|' + it.portion.toLowerCase();
    state.recents = [it, ...state.recents.filter((r) => r.name.toLowerCase() + '|' + r.portion.toLowerCase() !== key)].slice(0, CONFIG.maxRecents);
  }

  /** Guarda un peso del día. Si es el más reciente, actualiza el perfil y recalcula la meta (salvo metas a mano). */
  function recordWeight(kg, d = todayKey()) {
    state.weights = [...state.weights.filter((w) => w.d !== d), { d, kg }].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-730);
    const last = state.weights[state.weights.length - 1];
    if (state.profile && last.d === d && state.profile.weight !== kg) {
      state.profile = { ...state.profile, weight: kg };
      if (!state.targets.manual) state.targets = calcTargets(state.profile);
    }
  }
  const fmtKg = (n) => (Math.round(n * 10) / 10).toLocaleString('es-AR');

  /* ---------------- Render principal ---------------- */
  let fastTick = null;
  function render() {
    clearInterval(fastTick);
    $app.replaceChildren();
    if (!state.profile) { $app.append(renderWelcome()); return; }
    const screens = { hoy: renderToday, plan: renderPlan, progreso: renderProgress, ajustes: renderSettings };
    $app.append((screens[ui.tab] || renderToday)(), renderTabbar());
  }

  function renderTabbar() {
    const tab = (id, ic, label) => h('button', {
      class: 'tab', 'aria-current': ui.tab === id ? 'page' : null,
      onclick: () => { ui.tab = id; render(); window.scrollTo(0, 0); },
    }, h('span', { class: 'ic', 'aria-hidden': 'true', text: ic }), label);
    return h('nav', { class: 'tabbar', 'aria-label': 'Navegación' },
      tab('hoy', '◎', 'Diario'),
      tab('plan', '☷', 'Plan'),
      h('button', { class: 'fab', 'aria-label': 'Registrar comida', onclick: () => openAddSheet(mealByTime()) }, '📷'),
      tab('progreso', '↗', 'Progreso'),
      tab('ajustes', '⚙︎', 'Ajustes'));
  }

  function renderToday() {
    const k = ui.day;
    const items = dayItems(k);
    const t = totals(items);
    const tg = state.targets;
    const remaining = tg.kcal - t.kcal;
    const isToday = k === todayKey();

    const nav = h('div', { class: 'datenav' },
      h('button', { 'aria-label': 'Día anterior', onclick: () => { ui.day = shiftKey(k, -1); render(); } }, '‹'),
      h('span', { class: 'label', text: dateLabel(k) }),
      h('button', { 'aria-label': 'Día siguiente', disabled: isToday, onclick: () => { ui.day = shiftKey(k, 1); render(); } }, '›'));

    // Anillo de calorías
    const R = 64, C = 2 * Math.PI * R;
    const pct = tg.kcal > 0 ? clamp(t.kcal / tg.kcal, 0, 1) : 0;
    const ringSvg = svg('svg', { viewBox: '0 0 148 148', 'aria-hidden': 'true' });
    ringSvg.append(
      svg('circle', { class: 'track', cx: 74, cy: 74, r: R, fill: 'none', 'stroke-width': 12 }),
      svg('circle', { class: 'bar', cx: 74, cy: 74, r: R, fill: 'none', 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-dasharray': C.toFixed(2), 'stroke-dashoffset': (C * (1 - pct)).toFixed(2) }));
    const ring = h('div', { class: 'ring' + (remaining < 0 ? ' over' : ''), role: 'img', 'aria-label': `${fmt(t.kcal)} de ${fmt(tg.kcal)} kilocalorías` },
      ringSvg,
      h('div', { class: 'inner' },
        h('div', { class: 'big', text: fmt(Math.abs(remaining)) }),
        h('div', { class: 'lbl', text: remaining >= 0 ? 'kcal restantes' : 'kcal de más' })));

    const stat = (label, val) => h('div', { class: 'stat' }, h('span', { class: 'muted', text: label }), h('b', { text: val }));
    const macro = (cls, name, val, goal) => h('div', { class: `macro ${cls}` + (goal && val > goal * 1.1 ? ' over' : '') },
      h('div', { class: 'name' }, h('i', { class: `dot ${cls}` }), name),
      h('div', { class: 'val' }, h('b', { text: fmt(val) }), h('span', { class: 'muted', text: ` / ${fmt(goal)} g` })),
      h('div', { class: 'meter' }, h('i', { style: { width: `${goal ? clamp((val / goal) * 100, 0, 100) : 0}%` } })));

    const summary = h('section', { class: 'card', 'aria-label': 'Resumen del día' },
      h('div', { class: 'summary' }, ring,
        h('div', { class: 'stats' }, stat('Meta', fmt(tg.kcal)), stat('Comido', fmt(t.kcal)), stat('Restan', fmt(Math.max(0, remaining))))),
      h('div', { class: 'macros' },
        macro('p', 'Proteína', t.p, tg.p), macro('c', 'Carbos', t.c, tg.c), macro('f', 'Grasas', t.f, tg.f)));

    const meals = MEALS.map((m) => {
      const its = items.filter((i) => i.meal === m.id);
      const mt = totals(its);
      return h('section', { class: 'card', 'aria-label': m.label },
        h('div', { class: 'meal-head' },
          h('div', { class: 'meal-title' }, h('span', { class: 'meal-icon', 'aria-hidden': 'true', text: m.icon }),
            h('div', null, h('h3', { text: m.label }), h('div', { class: 'small muted', text: its.length ? `${fmt(mt.kcal)} kcal` : 'Sin registros' }))),
          h('button', { class: 'add-btn', 'aria-label': `Agregar a ${m.label}`, onclick: () => openAddSheet(m.id) }, '+ Agregar')),
        its.length ? h('ul', { class: 'items' }, its.map((it) => h('li', null,
          h('button', { class: 'item', onclick: () => openEditItem(it) },
            h('div', { class: 'grow' },
              h('div', { class: 'nm' }, it.name, it.src === 'foto' ? h('span', { class: 'src-badge', text: 'IA' }) : null),
              h('div', { class: 'meta', text: [it.portion, `P ${fmt(it.p)} · C ${fmt(it.c)} · G ${fmt(it.f)}`].filter(Boolean).join(' · ') })),
            h('span', { class: 'kc', text: `${fmt(it.kcal)}` }))))) : null);
    });

    const empty = items.length ? null : h('div', { class: 'empty muted' },
      h('div', { class: 'em', 'aria-hidden': 'true', text: '📸' }),
      h('p', null, 'Tocá el botón de la cámara para sacarle una foto a tu plato. La IA estima calorías y macros y vos lo revisás antes de guardar.'));

    return h('main', { class: 'screen' },
      h('header', { class: 'topbar' }, h('div', { class: 'brand' }, h('span', { class: 'brand-dot', 'aria-hidden': 'true', text: 'b' }), CONFIG.appName), nav),
      summary, isToday ? renderWaterCard(k) : null, isToday ? renderFastCard() : null, empty, meals);
  }

  /* ---------------- Bienvenida / perfil ---------------- */
  function profileForm(initial, onDone, submitLabel) {
    const p = { sex: 'x', age: '', height: '', weight: '', activity: 'ligero', goal: 'bajar', ...(initial || {}) };
    const seg = (options, key, label) => {
      const wrap = h('div', { class: 'seg', role: 'group', 'aria-label': label });
      const draw = () => {
        wrap.replaceChildren(...options.map((o) => h('button', {
          type: 'button', 'aria-pressed': String(p[key] === o.id),
          onclick: () => { p[key] = o.id; draw(); update(); },
        }, o.label)));
      };
      draw();
      return wrap;
    };
    const inp = (key, attrs) => h('input', {
      class: 'input', inputmode: 'decimal', value: p[key] === '' ? '' : String(p[key]), ...attrs,
      oninput: (e) => { p[key] = e.target.value; update(); },
    });
    const actSel = h('select', { class: 'input', onchange: (e) => { p.activity = e.target.value; update(); } },
      ACTIVITY.map((a) => h('option', { value: a.id, selected: a.id === p.activity }, `${a.label} · ${a.hint}`)));
    const result = h('div', { class: 'result-box', hidden: true });
    const err = h('p', { class: 'small', style: { color: 'var(--danger)' }, hidden: true });
    const submit = h('button', { class: 'btn primary', type: 'submit', disabled: true, text: submitLabel });

    function valid() {
      const age = parseFloat(p.age), hgt = parseFloat(p.height), w = parseFloat(String(p.weight).replace(',', '.'));
      if (!(age >= 18 && age <= 100)) return { msg: p.age !== '' ? 'Bocado está pensada para mayores de 18 años (edad entre 18 y 100).' : '' };
      if (!(hgt >= 120 && hgt <= 230)) return { msg: p.height !== '' ? 'Ingresá tu altura en centímetros (120–230).' : '' };
      if (!(w >= 30 && w <= 300)) return { msg: p.weight !== '' ? 'Ingresá tu peso en kg (30–300).' : '' };
      return { ok: { sex: p.sex, age, height: hgt, weight: w, activity: p.activity, goal: p.goal } };
    }
    function update() {
      const v = valid();
      submit.disabled = !v.ok;
      err.hidden = !v.msg; err.textContent = v.msg || '';
      if (v.ok) {
        const t = calcTargets(v.ok);
        result.hidden = false;
        result.replaceChildren(
          h('div', { class: 'small muted', text: 'Tu meta diaria estimada' }),
          h('div', { class: 'big', text: `${fmt(t.kcal)} kcal` }),
          h('div', { class: 'small' }, h('i', { class: 'dot p' }), `P ${t.p} g  `, h('i', { class: 'dot c' }), `C ${t.c} g  `, h('i', { class: 'dot f' }), `G ${t.f} g`));
      } else result.hidden = true;
    }
    const form = h('form', {
      novalidate: true,
      onsubmit: (e) => { e.preventDefault(); const v = valid(); if (v.ok) onDone(v.ok); },
    },
      h('div', { class: 'field' }, h('span', { text: 'Objetivo', 'aria-hidden': 'true' }), seg(GOALS, 'goal', 'Objetivo')),
      h('div', { class: 'field' }, h('span', { text: 'Sexo (para el cálculo metabólico)', 'aria-hidden': 'true' }), seg([{ id: 'f', label: 'Mujer' }, { id: 'm', label: 'Hombre' }, { id: 'x', label: 'Prefiero no decir' }], 'sex', 'Sexo')),
      h('div', { class: 'grid2' },
        h('label', { class: 'field' }, h('span', { text: 'Edad' }), inp('age', { inputmode: 'numeric', placeholder: 'años', 'aria-label': 'Edad en años' })),
        h('label', { class: 'field' }, h('span', { text: 'Altura (cm)' }), inp('height', { inputmode: 'numeric', placeholder: 'cm', 'aria-label': 'Altura en centímetros' }))),
      h('label', { class: 'field' }, h('span', { text: 'Peso actual (kg)' }), inp('weight', { placeholder: 'kg', 'aria-label': 'Peso en kilogramos' })),
      h('label', { class: 'field' }, h('span', { text: 'Actividad física' }), actSel),
      err, result, submit);
    update();
    return form;
  }

  function renderWelcome() {
    return h('main', { class: 'screen welcome' },
      h('div', { class: 'hero-ic', 'aria-hidden': 'true', text: '🥗' }),
      h('h1', { text: `Hola, esto es ${CONFIG.appName}` }),
      h('p', { class: 'muted' }, 'Sacale una foto a tu comida y obtené una estimación de calorías y macros. Primero calculemos tu meta diaria.'),
      h('div', { class: 'card' }, profileForm(null, (profile) => {
        state.profile = profile;
        state.targets = calcTargets(profile);
        recordWeight(profile.weight);
        save();
        render();
        window.scrollTo(0, 0);
        toast('¡Listo! Tu meta quedó configurada.');
      }, 'Empezar')),
      h('p', { class: 'small muted center' }, 'Tus datos quedan guardados solo en este dispositivo. Bocado no es un dispositivo médico; ante dudas consultá con un profesional de la salud.'));
  }

  /* ---------------- Hojas inferiores ---------------- */
  let sheetCleanup = null;
  function openSheet(title, body, opts = {}) {
    closeSheet(true);
    const close = () => closeSheet();
    const backdrop = h('div', { class: 'backdrop', onclick: opts.persistent ? null : close });
    const sheet = h('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
      h('div', { class: 'sheet-head' }, h('h2', { text: title }), h('button', { class: 'close-x', 'aria-label': 'Cerrar', onclick: close }, '✕')),
      h('div', { class: 'sheet-body' }, body));
    $sheetRoot.replaceChildren(backdrop, sheet);
    document.body.classList.add('locked');
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    sheetCleanup = () => { document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); };
    const first = sheet.querySelector('.close-x');
    if (first) first.focus({ preventScroll: true });
  }
  function closeSheet(silent) {
    if (sheetCleanup) { const c = sheetCleanup; sheetCleanup = null; c(); }
    $sheetRoot.replaceChildren();
    document.body.classList.remove('locked');
    if (!silent) render();
  }

  function mealChips(sel, onChange) {
    const wrap = h('div', { class: 'chips', role: 'group', 'aria-label': 'Comida' });
    const draw = () => wrap.replaceChildren(...MEALS.map((m) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(sel.value === m.id),
      onclick: () => { sel.value = m.id; draw(); if (onChange) onChange(m.id); },
    }, `${m.icon} ${m.label}`)));
    draw();
    return wrap;
  }

  /* ---------- Agregar comida ---------- */
  function openAddSheet(mealId) {
    const sel = { value: mealId };
    const hint = h('input', { class: 'input', maxlength: 200, placeholder: 'Opcional: "sin azúcar", "porción grande"…', 'aria-label': 'Detalle opcional para la foto' });
    const fileInput = (capture) => h('input', {
      type: 'file', accept: 'image/*', capture: capture ? 'environment' : null, 'aria-label': capture ? 'Sacar foto' : 'Elegir foto',
      onchange: (e) => { const f = e.target.files && e.target.files[0]; if (f) analyzePhoto(f, sel.value, hint.value.trim()); },
    });
    const recents = state.recents.slice(0, 8);
    const body = h('div', null,
      mealChips(sel),
      h('label', { class: 'field' }, h('span', { text: 'Detalle para la IA' }), hint),
      h('div', { class: 'choice-list' },
        h('label', { class: 'choice hero' }, h('span', { class: 'ci', 'aria-hidden': 'true', text: '📷' }),
          h('div', null, h('b', { text: 'Sacar foto' }), h('div', { class: 'small muted', text: 'La IA estima el plato' })), fileInput(true)),
        h('label', { class: 'choice' }, h('span', { class: 'ci', 'aria-hidden': 'true', text: '🖼️' }),
          h('div', null, h('b', { text: 'Elegir de la galería' }), h('div', { class: 'small muted', text: 'Usá una foto que ya tengas' })), fileInput(false)),
        h('button', { class: 'choice', type: 'button', onclick: () => openTextSheet(sel.value) }, h('span', { class: 'ci', 'aria-hidden': 'true', text: '✍️' }),
          h('div', null, h('b', { text: 'Describir lo que comí' }), h('div', { class: 'small muted', text: 'Ej.: "2 empanadas de carne y una coca zero"' }))),
        h('button', { class: 'choice', type: 'button', onclick: () => openBarcodeSheet(sel.value) }, h('span', { class: 'ci', 'aria-hidden': 'true', text: '🏷️' }),
          h('div', null, h('b', { text: 'Código de barras' }), h('div', { class: 'small muted', text: 'Productos envasados' }))),
        h('button', { class: 'choice', type: 'button', onclick: () => openReview({ items: [{ name: '', portion: '', kcal: 0, p: 0, c: 0, f: 0 }] }, sel.value, 'manual') },
          h('span', { class: 'ci', 'aria-hidden': 'true', text: '✏️' }),
          h('div', null, h('b', { text: 'Cargar a mano' }), h('div', { class: 'small muted', text: 'Si ya sabés los valores' })))),
      recents.length ? h('div', null,
        h('div', { class: 'section-lbl', text: 'Recientes' }),
        recents.map((r) => h('div', { class: 'recent' },
          h('div', { class: 'grow' }, h('div', { class: 'nm', style: { fontWeight: '600' }, text: r.name }),
            h('div', { class: 'small muted', text: [r.portion, `${fmt(r.kcal)} kcal`].filter(Boolean).join(' · ') })),
          h('button', {
            class: 'plus', 'aria-label': `Agregar ${r.name}`,
            onclick: () => { addItems(ui.day, [{ ...r, meal: sel.value, src: 'reciente' }]); closeSheet(); toast(`${r.name} agregado`); },
          }, '+')))) : null);
    openSheet('Registrar comida', body);
  }

  function openTextSheet(mealId) {
    const sel = { value: mealId };
    const ta = h('textarea', { class: 'input', maxlength: 300, placeholder: 'Ej.: Milanesa napolitana con puré, una porción mediana, y un vaso de agua', 'aria-label': 'Descripción de la comida' });
    const go = h('button', { class: 'btn primary', type: 'button', onclick: () => { const t = ta.value.trim(); if (t.length < 3) { toast('Contame un poco más de lo que comiste.'); return; } analyzeRequest({ text: t }, sel.value, null, 'texto'); } }, 'Analizar');
    openSheet('Describir comida', h('div', null, mealChips(sel), h('label', { class: 'field' }, h('span', { text: '¿Qué comiste?' }), ta), go));
    setTimeout(() => ta.focus(), 250);
  }

  /* ---------- Imagen: reducir y comprimir antes de enviar ---------- */
  async function loadImage(file) {
    if (!/^image\//.test(file.type || 'image/')) throw new Error('El archivo no es una imagen.');
    if (file.size > 30 * 1024 * 1024) throw new Error('La imagen es demasiado grande.');
    const url = URL.createObjectURL(file);
    try {
      return await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('No se pudo leer la imagen.'));
        i.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Corta una captura larga en tiras de hasta 1080×1400 px (con 80 px de solapamiento) para que la IA lea el texto:
   * la API de Claude achica las imágenes grandes y una captura entera quedaría ilegible. Máximo `maxTiles` tiras.
   * Al redibujar en canvas se descartan los metadatos EXIF.
   */
  async function imageToTiles(file, maxTiles = 6) {
    const img = await loadImage(file);
    const TILE = 1400, OVERLAP = 80;
    let scale = Math.min(1, 1080 / img.naturalWidth);
    let H = img.naturalHeight * scale;
    const need = Math.ceil((H - OVERLAP) / (TILE - OVERLAP));
    if (need > maxTiles) { scale *= (maxTiles * (TILE - OVERLAP) + OVERLAP) / H; H = img.naturalHeight * scale; }
    const W = Math.max(1, Math.round(img.naturalWidth * scale));
    const tiles = [];
    for (let y = 0; y < H && tiles.length < maxTiles; y += TILE - OVERLAP) {
      const th = Math.round(Math.min(TILE, H - y));
      if (th < 32) break;
      const canvas = document.createElement('canvas');
      canvas.width = W; canvas.height = th;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, th);
      ctx.drawImage(img, 0, y / scale, img.naturalWidth, th / scale, 0, 0, W, th);
      tiles.push(canvas.toDataURL('image/jpeg', 0.85).split(',')[1]);
      if (y + th >= H) break;
    }
    return tiles;
  }

  async function fileToJpegBase64(file) {
    const img = await loadImage(file);
    const scale = Math.min(1, CONFIG.maxImageSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const hgt = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = hgt;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, hgt);
    ctx.drawImage(img, 0, 0, w, hgt); // también descarta metadatos EXIF (ubicación GPS, etc.)
    const dataUrl = canvas.toDataURL('image/jpeg', CONFIG.jpegQuality);
    return { base64: dataUrl.split(',')[1], preview: dataUrl };
  }

  async function analyzePhoto(file, mealId, hint) {
    let img;
    try { img = await fileToJpegBase64(file); }
    catch (e) { toast(e.message || 'No se pudo procesar la imagen.'); return; }
    analyzeRequest({ image: img.base64, media_type: 'image/jpeg', text: hint || undefined }, mealId, img.preview, 'foto');
  }

  let inflight = null;
  async function analyzeRequest(payload, mealId, preview, src) {
    if (!navigator.onLine) {
      openErrorSheet('Sin conexión. Para analizar con IA necesitás internet; mientras tanto podés cargarlo a mano.', mealId, payload, preview, src);
      return;
    }
    const ctrl = new AbortController();
    inflight = ctrl;
    const timer = setTimeout(() => ctrl.abort(), CONFIG.requestTimeoutMs);
    openSheet('Analizando…', h('div', null,
      preview ? h('img', { class: 'preview', src: preview, alt: 'Foto de la comida' }) : null,
      h('div', { class: 'analyzing' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }),
        h('div', { class: 'muted', text: src === 'foto' ? 'Identificando alimentos y porciones…' : 'Calculando calorías y macros…' }))),
    // Si el usuario cierra la hoja, se cancela el pedido sin mostrar error.
    { persistent: true, onClose: () => { if (inflight === ctrl) { inflight = null; ctrl.abort(); } } });

    try {
      const res = await fetch(CONFIG.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, meal: mealId }),
        signal: ctrl.signal,
        credentials: 'same-origin',
        cache: 'no-store',
      });
      let data = null;
      try { data = await res.json(); } catch (_) { /* respuesta no JSON */ }
      if (!res.ok) throw new Error((data && data.error) || `Error del servidor (${res.status}).`);
      if (!data || !Array.isArray(data.items)) throw new Error('Respuesta inesperada del servidor.');
      if (inflight !== ctrl) return;
      if (!data.items.length) {
        openErrorSheet(data.nota || 'No pude identificar comida en la imagen. Probá con otra foto o describila.', mealId, payload, preview, src);
        return;
      }
      openReview({
        items: data.items.map((i) => ({ name: i.nombre, portion: i.porcion, kcal: i.kcal, p: i.proteina, c: i.carbohidratos, f: i.grasas })),
        confidence: data.confianza, note: data.nota, preview,
      }, mealId, src);
    } catch (e) {
      if (inflight !== ctrl) return;
      const msg = e.name === 'AbortError' ? 'El análisis tardó demasiado. Probá de nuevo.' : (e.message || 'No se pudo analizar.');
      openErrorSheet(msg, mealId, payload, preview, src);
    } finally {
      clearTimeout(timer);
      if (inflight === ctrl) inflight = null;
    }
  }

  function openErrorSheet(msg, mealId, payload, preview, src) {
    openSheet('No se pudo analizar', h('div', { class: 'stack' },
      preview ? h('img', { class: 'preview', src: preview, alt: 'Foto de la comida' }) : null,
      h('p', { text: msg }),
      h('button', { class: 'btn primary', onclick: () => analyzeRequest(payload, mealId, preview, src) }, 'Reintentar'),
      h('button', { class: 'btn secondary', onclick: () => openReview({ items: [{ name: '', portion: '', kcal: 0, p: 0, c: 0, f: 0 }] }, mealId, 'manual') }, 'Cargar a mano')));
  }

  /* ---------- Revisión antes de guardar ---------- */
  function openReview(result, mealId, src) {
    const sel = { value: mealId };
    let factor = 1;
    const rows = result.items.map((i) => ({ name: i.name || '', portion: i.portion || '', kcal: num(i.kcal, 0, 5000), p: num(i.p, 0, 500), c: num(i.c, 0, 800), f: num(i.f, 0, 400) }));
    const list = h('div');
    const totalBox = h('div', { class: 'totals' });
    const saveBtn = h('button', { class: 'btn primary', type: 'button' });

    function drawTotals() {
      const t = rows.reduce((a, r) => ({ kcal: a.kcal + r.kcal, p: a.p + r.p, c: a.c + r.c, f: a.f + r.f }), { kcal: 0, p: 0, c: 0, f: 0 });
      totalBox.replaceChildren(
        h('div', null, h('div', { class: 'small muted', text: 'Total' }), h('div', { class: 't-k', text: `${fmt(t.kcal * factor)} kcal` })),
        h('div', { class: 'small', style: { textAlign: 'right' } },
          h('div', null, h('i', { class: 'dot p' }), `P ${fmt(t.p * factor)} g`),
          h('div', null, h('i', { class: 'dot c' }), `C ${fmt(t.c * factor)} g`),
          h('div', null, h('i', { class: 'dot f' }), `G ${fmt(t.f * factor)} g`)));
      const n = rows.filter((r) => r.name.trim()).length;
      saveBtn.disabled = n === 0;
      saveBtn.textContent = `Guardar en ${MEALS.find((m) => m.id === sel.value).label}`;
    }
    function numField(r, key, label, max) {
      return h('label', { class: 'field' }, h('span', { class: 'mini-lbl', text: label }),
        h('input', { class: 'input', inputmode: 'decimal', value: r[key] ? String(Math.round(r[key] * 10) / 10) : '', placeholder: '0', 'aria-label': label,
          oninput: (e) => { r[key] = num(e.target.value, 0, max); drawTotals(); } }));
    }
    function drawList() {
      list.replaceChildren(...rows.map((r, idx) => h('div', { class: 'rv-item' },
        h('div', { class: 'row' },
          h('input', { class: 'input', value: r.name, maxlength: 80, placeholder: 'Alimento', 'aria-label': 'Nombre del alimento', oninput: (e) => { r.name = e.target.value; drawTotals(); } }),
          h('button', { class: 'rm', type: 'button', 'aria-label': 'Quitar', onclick: () => { rows.splice(idx, 1); drawList(); drawTotals(); } }, '✕')),
        h('div', { class: 'row' },
          h('input', { class: 'input', value: r.portion, maxlength: 60, placeholder: 'Porción (ej.: 1 plato, 150 g)', 'aria-label': 'Porción', oninput: (e) => { r.portion = e.target.value; } })),
        h('div', { class: 'grid4' }, numField(r, 'kcal', 'kcal', 5000), numField(r, 'p', 'Prot g', 500), numField(r, 'c', 'Carb g', 800), numField(r, 'f', 'Grasa g', 400)))));
    }
    const factorWrap = h('div', { class: 'factor', role: 'group', 'aria-label': 'Ajustar porción' });
    function drawFactor() {
      factorWrap.replaceChildren(...[0.5, 0.75, 1, 1.25, 1.5, 2].map((fv) => h('button', {
        type: 'button', class: 'chip', 'aria-pressed': String(factor === fv),
        onclick: () => { factor = fv; drawFactor(); drawTotals(); },
      }, `${String(fv).replace('.', ',')}×`)));
    }

    saveBtn.addEventListener('click', () => {
      const valid = rows.filter((r) => r.name.trim());
      if (!valid.length) return;
      addItems(ui.day, valid.map((r) => ({
        meal: sel.value, src,
        name: r.name.trim(),
        portion: factor !== 1 ? `${r.portion ? r.portion + ' ' : ''}(×${String(factor).replace('.', ',')})`.trim() : r.portion,
        kcal: r.kcal * factor, p: r.p * factor, c: r.c * factor, f: r.f * factor,
      })));
      closeSheet();
      toast(valid.length === 1 ? 'Comida guardada' : `${valid.length} alimentos guardados`);
    });

    drawList(); drawFactor(); drawTotals();
    const conf = result.confidence && ['alta', 'media', 'baja'].includes(result.confidence) ? result.confidence : null;
    const isAI = src === 'foto' || src === 'texto';
    openSheet(isAI ? 'Revisá la estimación' : src === 'codigo' ? 'Revisá el producto' : 'Cargar comida', h('div', null,
      result.preview ? h('img', { class: 'preview', src: result.preview, alt: 'Foto de la comida', style: { maxHeight: '170px', marginBottom: '12px' } }) : null,
      mealChips(sel, drawTotals),
      conf ? h('div', { style: { marginBottom: '6px' } }, h('span', { class: `badge ${conf}`, text: `Confianza ${conf}` })) : null,
      result.note ? h('div', { class: 'note', text: result.note }) : null,
      list,
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { rows.push({ name: '', portion: '', kcal: 0, p: 0, c: 0, f: 0 }); drawList(); drawTotals(); } }, '+ Agregar otro alimento'),
      isAI || src === 'codigo' ? h('div', null, h('div', { class: 'section-lbl', text: 'Ajustar porción total' }), factorWrap) : null,
      totalBox,
      saveBtn,
      isAI ? h('p', { class: 'small muted center', text: 'Es una estimación aproximada. Corregí lo que haga falta antes de guardar.' }) : null));
  }

  /* ---------- Editar / borrar un registro ---------- */
  function openEditItem(it) {
    const d = { ...it };
    const sel = { value: d.meal };
    const f = (key, label, max, isText) => h('label', { class: 'field' }, h('span', { text: label }),
      h('input', { class: 'input', value: isText ? d[key] : String(Math.round(d[key] * 10) / 10), inputmode: isText ? null : 'decimal', maxlength: isText ? 80 : null,
        oninput: (e) => { d[key] = isText ? e.target.value : num(e.target.value, 0, max); } }));
    openSheet('Editar registro', h('div', null,
      mealChips(sel),
      f('name', 'Alimento', 0, true), f('portion', 'Porción', 0, true),
      h('div', { class: 'grid2' }, f('kcal', 'Calorías (kcal)', 5000), f('p', 'Proteína (g)', 500)),
      h('div', { class: 'grid2' }, f('c', 'Carbohidratos (g)', 800), f('f', 'Grasas (g)', 400)),
      h('div', { class: 'stack' },
        h('button', { class: 'btn primary', onclick: () => {
          if (!String(d.name).trim()) { toast('El nombre no puede quedar vacío.'); return; }
          const clean = cleanItem({ ...d, meal: sel.value });
          state.days[ui.day] = dayItems(ui.day).map((x) => (x.id === it.id ? clean : x));
          save(); closeSheet(); toast('Registro actualizado');
        } }, 'Guardar cambios'),
        h('button', { class: 'btn danger', onclick: () => {
          state.days[ui.day] = dayItems(ui.day).filter((x) => x.id !== it.id);
          if (!state.days[ui.day].length) delete state.days[ui.day];
          save(); closeSheet(); toast('Registro eliminado');
        } }, 'Eliminar'))));
  }

  /* ---------------- Agua ---------------- */
  /** Meta orientativa: 35 ml por kg, redondeada a 250 ml, entre 1,5 y 4 litros. */
  const waterGoal = () => clamp(Math.round((state.profile.weight * 35) / 250) * 250, 1500, 4000);
  function renderWaterCard(k) {
    const ml = state.water[k] || 0, goal = waterGoal();
    const add = (d) => {
      const v = clamp(ml + d, 0, 10000);
      if (v) state.water[k] = v; else delete state.water[k];
      save(); render();
    };
    return h('section', { class: 'card', 'aria-label': 'Agua' },
      h('div', { class: 'meal-head' },
        h('div', { class: 'meal-title' }, h('span', { class: 'meal-icon', 'aria-hidden': 'true', text: '💧' }),
          h('div', null, h('h3', { text: 'Agua' }), h('div', { class: 'small muted', text: `${fmt(ml)} de ${fmt(goal)} ml` }))),
        h('div', { class: 'mini-btns' },
          h('button', { class: 'add-btn', 'aria-label': 'Restar 250 ml', disabled: !ml, onclick: () => add(-250) }, '−'),
          h('button', { class: 'add-btn', 'aria-label': 'Sumar un vaso de 250 ml', onclick: () => add(250) }, '+ 250 ml'))),
      h('div', { class: 'meter water', role: 'img', 'aria-label': `${fmt(ml)} de ${fmt(goal)} mililitros` }, h('i', { style: { width: `${clamp((ml / goal) * 100, 0, 100)}%` } })));
  }

  /* ---------------- Ayuno intermitente ---------------- */
  function fmtDur(ms) { const m = Math.max(0, Math.floor(ms / 60000)); return `${Math.floor(m / 60)} h ${pad(m % 60)} min`; }
  function renderFastCard() {
    const f = state.fast;
    const status = h('div', { class: 'small muted' });
    const bar = h('i');
    let body;
    if (f.start) {
      const goalMs = f.goal * 36e5;
      const upd = () => {
        const el = Date.now() - f.start;
        status.textContent = el >= goalMs ? `¡Meta cumplida! Llevás ${fmtDur(el)}` : `${fmtDur(el)} · faltan ${fmtDur(goalMs - el)}`;
        bar.style.width = `${clamp((el / goalMs) * 100, 0, 100)}%`;
      };
      upd();
      fastTick = setInterval(upd, 30000);
      const end = new Date(f.start + goalMs).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' });
      body = [
        h('div', { class: 'meter fast' }, bar),
        h('div', { class: 'small muted', text: `Ayuno ${f.goal}:${24 - f.goal} · termina a las ${end}` }),
        h('button', { class: 'btn secondary', onclick: () => {
          const dur = Date.now() - f.start;
          state.fast = { ...f, start: null, log: [...f.log, { s: f.start, e: Date.now() }].slice(-60) };
          save(); render(); toast(`Ayuno terminado: ${fmtDur(dur)}`);
        } }, 'Terminar ayuno'),
      ];
    } else {
      const last = f.log[f.log.length - 1];
      status.textContent = last ? `Último ayuno: ${fmtDur(last.e - last.s)}` : 'Empezalo cuando termines tu última comida.';
      body = [
        h('div', { class: 'chips', role: 'group', 'aria-label': 'Protocolo de ayuno' }, [16, 18, 20].map((g) => h('button', {
          type: 'button', class: 'chip', 'aria-pressed': String(f.goal === g),
          onclick: () => { state.fast = { ...f, goal: g }; save(); render(); },
        }, `${g}:${24 - g}`))),
        h('button', { class: 'btn primary', onclick: () => { state.fast = { ...f, start: Date.now() }; save(); render(); toast('Ayuno iniciado'); } }, 'Empezar ayuno'),
        h('p', { class: 'small muted', style: { margin: 0 }, text: 'Si tenés diabetes, estás embarazada o tenés otra condición de salud, consultá antes con un profesional.' }),
      ];
    }
    return h('section', { class: 'card', 'aria-label': 'Ayuno intermitente' },
      h('div', { class: 'meal-title' }, h('span', { class: 'meal-icon', 'aria-hidden': 'true', text: '⏱️' }),
        h('div', null, h('h3', { text: 'Ayuno intermitente' }), status)),
      h('div', { class: 'stack', style: { marginTop: '10px' } }, body));
  }

  /* ---------------- Progreso ---------------- */
  /** Línea de evolución en el tiempo. points: [{ d: 'AAAA-MM-DD', v }] ordenados por fecha. */
  function lineChart(points, unit) {
    const W = 320, H = 140, P = 12;
    const t0 = parseKey(points[0].d).getTime(), span = Math.max(1, parseKey(points[points.length - 1].d).getTime() - t0);
    const vals = points.map((x) => x.v);
    const lo = Math.min(...vals) - 0.5, hi = Math.max(...vals) + 0.5;
    const pts = points.map((x) => [P + ((parseKey(x.d).getTime() - t0) / span) * (W - 2 * P), P + ((hi - x.v) / (hi - lo)) * (H - 2 * P)]);
    const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'wchart', role: 'img', 'aria-label': `Evolución: de ${fmtKg(vals[0])} a ${fmtKg(vals[vals.length - 1])} ${unit}` });
    el.append(svg('polyline', { class: 'line', points: pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' '), fill: 'none', 'stroke-width': 2.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    for (const [x, y] of pts) el.append(svg('circle', { class: 'pt', cx: x.toFixed(1), cy: y.toFixed(1), r: 3 }));
    return el;
  }

  function renderProgress() {
    const ws = state.weights.slice(-90);
    const first = ws[0], last = ws[ws.length - 1];
    let weightSub = 'Todavía no cargaste ningún peso.';
    if (last) {
      const delta = last.kg - first.kg;
      weightSub = `${fmtKg(last.kg)} kg` + (ws.length > 1 ? ` · ${delta > 0 ? '+' : ''}${fmtKg(delta)} kg desde ${dateLabel(first.d).toLowerCase()}` : '');
    }
    const tg = state.targets;
    const days = Array.from({ length: 7 }, (_, i) => shiftKey(todayKey(), i - 6));
    const kc = days.map((d) => totals(dayItems(d)).kcal);
    const logged = kc.filter((x) => x > 0);
    const avg = logged.length ? logged.reduce((a, b) => a + b, 0) / logged.length : 0;
    const max = Math.max(tg.kcal, ...kc) || 1;
    const bars = h('div', { class: 'bars', role: 'img', 'aria-label': `Calorías de los últimos 7 días, promedio ${fmt(avg)} kcal` },
      days.map((d, i) => h('div', { class: 'bar-col' + (kc[i] > tg.kcal * 1.05 ? ' over' : '') },
        h('div', { class: 'bar-track' }, h('i', { style: { height: `${(kc[i] / max) * 100}%` } })),
        h('span', { class: 'small muted', text: parseKey(d).toLocaleDateString('es-AR', { weekday: 'narrow' }).toUpperCase() }))));
    return h('main', { class: 'screen' },
      h('header', { class: 'topbar' }, h('h1', { text: 'Progreso' })),
      h('section', { class: 'card', 'aria-label': 'Peso' },
        h('div', { class: 'meal-head' },
          h('div', null, h('h3', { text: 'Peso' }), h('div', { class: 'small muted', text: weightSub })),
          h('button', { class: 'add-btn', onclick: () => openWeightSheet() }, '+ Peso')),
        ws.length > 1 ? lineChart(ws.map((w) => ({ d: w.d, v: w.kg })), 'kg') : h('p', { class: 'small muted', text: ws.length ? 'Cargá otro peso para ver la evolución.' : 'Pesate siempre en las mismas condiciones (por ejemplo, a la mañana) para comparar mejor.' })),
      renderBodyCard(),
      h('section', { class: 'card', 'aria-label': 'Calorías de la semana' },
        h('h3', { text: 'Calorías de la semana' }),
        h('div', { class: 'small muted', text: logged.length ? `Promedio ${fmt(avg)} kcal por día registrado (${logged.length} de 7) · meta ${fmt(tg.kcal)}` : 'Sin registros en los últimos 7 días.' }),
        bars),
      ws.length ? h('section', { class: 'card', 'aria-label': 'Historial de peso' },
        h('h3', { text: 'Historial' }),
        h('ul', { class: 'items' }, ws.slice(-10).reverse().map((w) => h('li', null,
          h('button', { class: 'item', onclick: () => openWeightSheet(w) },
            h('div', { class: 'grow' }, h('div', { class: 'nm', text: dateLabel(w.d) })),
            h('span', { class: 'kc', text: `${fmtKg(w.kg)} kg` })))))) : null,
      h('p', { class: 'small muted center', text: 'Para traer el peso de tu balanza vía Apple Salud, usá "Pegar peso de Apple Salud" en Ajustes.' }));
  }

  function openWeightSheet(w) {
    const isEdit = !!(w && w.d);
    const d = { kg: isEdit ? String(w.kg).replace('.', ',') : '', day: isEdit ? w.d : todayKey() };
    const kgIn = h('input', { class: 'input', inputmode: 'decimal', placeholder: 'kg', value: d.kg, 'aria-label': 'Peso en kilogramos', oninput: (e) => { d.kg = e.target.value; } });
    const dayIn = h('input', { class: 'input', type: 'date', value: d.day, max: todayKey(), disabled: isEdit, 'aria-label': 'Fecha', oninput: (e) => { d.day = e.target.value; } });
    openSheet(isEdit ? 'Editar peso' : 'Registrar peso', h('div', { class: 'stack' },
      h('label', { class: 'field' }, h('span', { text: 'Peso (kg)' }), kgIn),
      h('label', { class: 'field' }, h('span', { text: 'Fecha' }), dayIn),
      h('button', { class: 'btn primary', onclick: () => {
        const kg = parseWeight(d.kg);
        if (kg === null) { toast('Ingresá un peso entre 30 y 300 kg.'); return; }
        if (!DAY_RE.test(d.day) || d.day > todayKey()) { toast('Elegí una fecha válida.'); return; }
        const before = state.targets.kcal;
        recordWeight(kg, d.day);
        save(); closeSheet();
        toast(state.targets.kcal !== before ? `Peso guardado. Nueva meta: ${fmt(state.targets.kcal)} kcal` : 'Peso guardado');
      } }, 'Guardar'),
      isEdit ? h('button', { class: 'btn danger', onclick: () => { state.weights = state.weights.filter((x) => x.d !== w.d); save(); closeSheet(); toast('Peso eliminado'); } }, 'Eliminar') : null));
    if (!isEdit) setTimeout(() => kgIn.focus(), 250);
  }

  /* ---------------- Plan de comidas con IA ---------------- */
  const mealOf = (id) => MEALS.find((m) => m.id === id) || MEALS[MEALS.length - 1];
  function planMealCard(m) {
    return h('section', { class: 'card', 'aria-label': m.name },
      h('div', { class: 'meal-head' },
        h('div', { class: 'meal-title' }, h('span', { class: 'meal-icon', 'aria-hidden': 'true', text: mealOf(m.meal).icon }),
          h('div', null, h('h3', { text: m.name }), h('div', { class: 'small muted', text: `${mealOf(m.meal).label} · ${fmt(m.kcal)} kcal · P ${fmt(m.p)} · C ${fmt(m.c)} · G ${fmt(m.f)}` }))),
        h('button', { class: 'add-btn', 'aria-label': `Agregar ${m.name} al diario de hoy`, onclick: () => {
          addItems(todayKey(), [{ ...m, portion: '1 porción', src: 'plan' }]);
          toast(`${m.name}: agregado al diario de hoy`);
        } }, '+ Diario')),
      m.ingredients.length ? h('ul', { class: 'ing' }, m.ingredients.map((i) => h('li', { text: i }))) : null,
      m.steps ? h('p', { class: 'small muted', style: { marginBottom: 0 }, text: m.steps }) : null);
  }
  function renderPlan() {
    const pl = state.plan, tg = state.targets;
    const opts = { n: pl ? pl.n : 4, prefs: pl ? pl.prefs : '' };
    const nWrap = h('div', { class: 'chips', role: 'group', 'aria-label': 'Comidas por día' });
    const drawN = () => nWrap.replaceChildren(...[3, 4, 5].map((n) => h('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(opts.n === n), onclick: () => { opts.n = n; drawN(); },
    }, `${n} comidas`)));
    drawN();
    const form = h('section', { class: 'card', 'aria-label': 'Generar plan' },
      h('div', { class: 'small muted', text: `Tu meta: ${fmt(tg.kcal)} kcal · P ${fmt(tg.p)} g · C ${fmt(tg.c)} g · G ${fmt(tg.f)} g` }),
      h('div', { class: 'field', style: { marginTop: '10px' } }, h('span', { text: 'Comidas por día', 'aria-hidden': 'true' }), nWrap),
      h('label', { class: 'field' }, h('span', { text: 'Preferencias (opcional)' }),
        h('input', { class: 'input', maxlength: 200, value: opts.prefs, placeholder: 'Ej.: vegetariano, sin lactosa, no me gusta el pescado', 'aria-label': 'Preferencias', oninput: (e) => { opts.prefs = e.target.value; } })),
      h('button', { class: 'btn primary', onclick: () => generatePlan(opts) }, pl ? 'Generar otro plan' : 'Generar plan con IA'));

    let view = null;
    if (pl) {
      const t = totals(pl.meals);
      view = [
        h('div', { class: 'section-lbl', text: pl.d === todayKey() ? 'Plan de hoy' : `Plan del ${dateLabel(pl.d).toLowerCase()}` }),
        pl.note ? h('div', { class: 'note', text: pl.note }) : null,
        pl.meals.map(planMealCard),
        h('p', { class: 'small muted center', text: `Total del plan: ${fmt(t.kcal)} kcal · P ${fmt(t.p)} · C ${fmt(t.c)} · G ${fmt(t.f)} g` }),
        pl.shopping.length ? h('section', { class: 'card', 'aria-label': 'Lista de compras' },
          h('h3', { text: 'Lista de compras' }),
          h('ul', { class: 'checklist' }, pl.shopping.map((it, i) => h('li', null, h('label', null,
            h('input', { type: 'checkbox', checked: it.done, onchange: (e) => { pl.shopping[i] = { ...it, done: e.target.checked }; save(); } }),
            h('span', { text: it.t })))))) : null,
        h('p', { class: 'small muted center', text: 'Plan orientativo generado por IA. Revisá los ingredientes si tenés alergias o intolerancias.' }),
      ];
    }
    return h('main', { class: 'screen' }, h('header', { class: 'topbar' }, h('h1', { text: 'Plan de comidas' })), renderFridge(), h('div', { class: 'section-lbl', text: 'Plan del día completo' }), form, view);
  }

  async function generatePlan(opts) {
    if (!navigator.onLine) { toast('Necesitás conexión para generar un plan.'); return; }
    const ctrl = new AbortController();
    inflight = ctrl;
    const timer = setTimeout(() => ctrl.abort(), CONFIG.requestTimeoutMs);
    openSheet('Armando tu plan…', h('div', { class: 'analyzing' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }),
      h('div', { class: 'muted', text: 'La IA arma comidas que cuadren con tu meta…' })),
    { persistent: true, onClose: () => { if (inflight === ctrl) { inflight = null; ctrl.abort(); } } });
    try {
      const tg = state.targets;
      const res = await fetch(CONFIG.planUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal, credentials: 'same-origin', cache: 'no-store',
        body: JSON.stringify({ kcal: Math.round(tg.kcal), p: Math.round(tg.p), c: Math.round(tg.c), f: Math.round(tg.f), comidas: opts.n, preferencias: opts.prefs.trim() || undefined }),
      });
      let data = null;
      try { data = await res.json(); } catch (_) { /* no JSON */ }
      if (!res.ok) throw new Error((data && data.error) || `Error del servidor (${res.status}).`);
      if (!data || !Array.isArray(data.comidas)) throw new Error('Respuesta inesperada del servidor.');
      if (inflight !== ctrl) return;
      const plan = sanitizeState({ plan: {
        d: todayKey(), n: opts.n, prefs: opts.prefs.trim(), note: data.nota,
        meals: data.comidas.map((m) => ({ meal: m.momento, name: m.nombre, kcal: m.kcal, p: m.proteina, c: m.carbohidratos, f: m.grasas, ingredients: m.ingredientes, steps: m.preparacion })),
        shopping: (Array.isArray(data.lista_compras) ? data.lista_compras : []).map((t) => ({ t: String(t), done: false })),
      } }).plan;
      if (!plan) throw new Error('El plan vino vacío. Probá de nuevo.');
      state.plan = plan;
      save(); closeSheet(); toast('Plan listo');
    } catch (e) {
      if (inflight !== ctrl) return;
      closeSheet();
      toast(e.name === 'AbortError' ? 'Tardó demasiado. Probá de nuevo.' : (e.message || 'No se pudo generar el plan.'), 4000);
    } finally {
      clearTimeout(timer);
      if (inflight === ctrl) inflight = null;
    }
  }

  /* ---------------- Código de barras (Open Food Facts) ---------------- */
  function openBarcodeSheet(mealId) {
    const sel = { value: mealId };
    const codeIn = h('input', { class: 'input', inputmode: 'numeric', maxlength: 14, autocomplete: 'off', placeholder: 'Ej.: 7790000000000', 'aria-label': 'Número del código de barras' });
    const go = () => lookupBarcode(codeIn.value.replace(/\D/g, ''), sel.value);
    codeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    // Safari en iOS no tiene BarcodeDetector: ahí se escribe el número.
    const canScan = 'BarcodeDetector' in window && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function';
    openSheet('Código de barras', h('div', { class: 'stack' },
      mealChips(sel),
      canScan ? h('button', { class: 'btn secondary', type: 'button', onclick: () => scanBarcode(sel.value) }, '📷 Escanear con la cámara')
        : h('p', { class: 'small muted', style: { margin: 0 }, text: 'Escribí los números que aparecen debajo de las barras del envase.' }),
      h('label', { class: 'field' }, h('span', { text: 'Número del código' }), codeIn),
      h('button', { class: 'btn primary', type: 'button', onclick: go }, 'Buscar producto'),
      h('p', { class: 'small muted center', text: 'Datos de Open Food Facts, una base abierta y colaborativa. Controlalos con la etiqueta.' })));
    if (!canScan) setTimeout(() => codeIn.focus(), 250);
  }

  async function scanBarcode(mealId) {
    let stream, detector;
    try {
      detector = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e'] });
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    } catch (_) { toast('No se pudo abrir la cámara. Escribí el número a mano.'); return; }
    let stopped = false;
    const stop = () => { stopped = true; stream.getTracks().forEach((t) => t.stop()); };
    const video = h('video', { class: 'preview', playsinline: true, muted: true, autoplay: true, 'aria-label': 'Vista de la cámara' });
    video.srcObject = stream;
    openSheet('Escaneando…', h('div', null, video, h('p', { class: 'small muted center', text: 'Apuntá al código de barras del envase.' })),
      { onClose: stop });
    while (!stopped) {
      try {
        const found = (await detector.detect(video)).find((b) => /^\d{8,14}$/.test(b.rawValue));
        if (found) { stop(); lookupBarcode(found.rawValue, mealId); return; }
      } catch (_) { /* cuadro no listo todavía */ }
      await new Promise((r) => setTimeout(r, 300));
    }
  }

  async function lookupBarcode(code, mealId) {
    if (!/^\d{8,14}$/.test(code)) { toast('El código tiene entre 8 y 14 números.'); return; }
    if (!navigator.onLine) { toast('Necesitás conexión para buscar el producto.'); return; }
    openSheet('Buscando…', h('div', { class: 'analyzing' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), h('div', { class: 'muted', text: 'Buscando el producto…' })));
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 15000);
    try {
      const res = await fetch(`${CONFIG.foodUrl}?code=${code}`, { credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal });
      let d = null;
      try { d = await res.json(); } catch (_) { /* no JSON */ }
      if (!res.ok) throw new Error((d && d.error) || `Error del servidor (${res.status}).`);
      if (!d || !d.por100) throw new Error('Respuesta inesperada del servidor.');
      const hasServing = d.porcion_g >= 1;
      const k = (hasServing ? d.porcion_g : 100) / 100, n = d.por100;
      openReview({
        items: [{ name: [d.nombre, d.marca].filter(Boolean).join(' · ').slice(0, 80), portion: hasServing ? `1 porción (${fmt(d.porcion_g)} g)` : '100 g',
          kcal: n.kcal * k, p: n.proteina * k, c: n.carbohidratos * k, f: n.grasas * k }],
        note: `Valores ${hasServing ? 'por porción según el envase' : 'cada 100 g'}. Si comiste otra cantidad, usá los multiplicadores o editá los números.`,
      }, mealId, 'codigo');
    } catch (e) {
      openSheet('Código de barras', h('div', { class: 'stack' },
        h('p', { text: e.name === 'AbortError' ? 'La búsqueda tardó demasiado. Probá de nuevo.' : (e.message || 'No se pudo buscar el producto.') }),
        h('button', { class: 'btn primary', onclick: () => openBarcodeSheet(mealId) }, 'Probar otro código'),
        h('button', { class: 'btn secondary', onclick: () => openReview({ items: [{ name: '', portion: '', kcal: 0, p: 0, c: 0, f: 0 }] }, mealId, 'manual') }, 'Cargar a mano')));
    } finally {
      clearTimeout(timer);
    }
  }

  /* ---------------- Composición corporal (balanza) ---------------- */
  const fmt1 = (n) => (Math.round(n * 10) / 10).toLocaleString('es-AR');
  /** Copia al perfil la masa magra de la última medición y recalcula la meta si corresponde. */
  function syncLean() {
    const last = [...state.body].reverse().find((e) => e.lean);
    const lean = last ? last.lean : null;
    if (state.profile.lean === lean) return;
    state.profile = { ...state.profile, lean, useLean: lean ? state.profile.useLean : false };
    if (!state.targets.manual) state.targets = calcTargets(state.profile);
  }

  function renderBodyCard() {
    const list = state.body;
    const last = list[list.length - 1], prev = list[list.length - 2];
    const p = state.profile;
    const fileIn = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Importar captura de la balanza',
      onchange: (e) => { const f = e.target.files && e.target.files[0]; if (f) importBodyScreenshot(f); } });
    const grid = last
      ? h('div', { class: 'body-grid' }, BODY.filter((f) => last[f.k] != null).map((f) => {
        const d = prev && prev[f.k] != null ? Math.round((last[f.k] - prev[f.k]) * 10) / 10 : 0;
        return h('div', { class: 'body-cell' },
          h('b', { text: `${fmt1(last[f.k])}${f.unit ? ' ' + f.unit : ''}` }),
          h('span', { class: 'small muted', text: f.label + (d ? ` (${d > 0 ? '+' : ''}${fmt1(d)})` : '') }));
      }))
      : h('p', { class: 'small muted', text: 'Importá una captura de la app de tu balanza (Mi Fitness, Zepp Life u otra): la IA lee los valores y vos los revisás antes de guardar.' });
    const fatPts = list.filter((e) => e.fat).map((e) => ({ d: e.d, v: e.fat }));
    const leanRow = p.lean ? h('label', { class: 'toggle-row' },
      h('input', { type: 'checkbox', checked: p.useLean, onchange: (e) => {
        state.profile = { ...p, useLean: e.target.checked };
        if (!state.targets.manual) state.targets = calcTargets(state.profile);
        save(); render(); toast(`Meta diaria: ${fmt(state.targets.kcal)} kcal`);
      } }),
      h('span', null, h('b', { text: 'Calcular mi meta con la masa magra' }),
        h('div', { class: 'small muted', text: `Fórmula Katch-McArdle: ${fmt(370 + 21.6 * p.lean)} kcal en reposo con ${fmt1(p.lean)} kg de masa magra.` }))) : null;
    return h('section', { class: 'card', 'aria-label': 'Composición corporal' },
      h('div', { class: 'meal-head' },
        h('div', null, h('h3', { text: 'Composición corporal' }),
          h('div', { class: 'small muted', text: last ? `Última medición: ${dateLabel(last.d).toLowerCase()}` : 'Sin mediciones' })),
        h('div', { class: 'mini-btns' },
          h('label', { class: 'add-btn file-btn' }, '📷 Captura', fileIn),
          h('button', { class: 'add-btn', 'aria-label': 'Cargar medición a mano', onclick: () => openBodyReview({}, null) }, '✏️'))),
      grid,
      fatPts.length > 1 ? h('div', null, h('div', { class: 'small muted', style: { marginTop: '12px' }, text: 'Grasa corporal (%)' }), lineChart(fatPts, '%')) : null,
      leanRow,
      list.length > 1 ? h('ul', { class: 'items' }, list.slice(-5).reverse().map((e) => h('li', null,
        h('button', { class: 'item', onclick: () => openBodyReview(e, e) },
          h('div', { class: 'grow' }, h('div', { class: 'nm', text: dateLabel(e.d) }),
            h('div', { class: 'meta', text: BODY.filter((f) => e[f.k] != null).slice(0, 3).map((f) => `${f.label} ${fmt1(e[f.k])}${f.unit === '%' ? '%' : ''}`).join(' · ') })))))) : null,
      last ? h('button', { class: 'btn ghost', type: 'button', onclick: () => openBodyReview(last, last) }, 'Editar última medición') : null,
      h('p', { class: 'small muted', style: { marginBottom: 0 }, text: 'La captura se envía a la IA solo para leer los números y no se guarda. Si querés, recortá tu nombre antes. Los valores de bioimpedancia son estimaciones: miralos como tendencia.' }));
  }

  function openBodyReview(values, existing, note) {
    const v = {};
    for (const f of BODY) v[f.k] = values[f.k] != null ? String(values[f.k]).replace('.', ',') : '';
    const st = { day: existing ? existing.d : (DAY_RE.test(values.d || '') && values.d <= todayKey() ? values.d : todayKey()), useWeight: true };
    const fields = BODY.map((f) => h('label', { class: 'field' }, h('span', { class: 'mini-lbl', text: f.label + (f.unit ? ` (${f.unit})` : '') }),
      h('input', { class: 'input', inputmode: 'decimal', value: v[f.k], placeholder: '—', 'aria-label': f.label, oninput: (e) => { v[f.k] = e.target.value; } })));
    openSheet(existing ? 'Editar medición' : 'Revisá la medición', h('div', null,
      note ? h('div', { class: 'note', text: note }) : null,
      h('label', { class: 'field' }, h('span', { text: 'Fecha' }),
        h('input', { class: 'input', type: 'date', value: st.day, max: todayKey(), disabled: !!existing, 'aria-label': 'Fecha de la medición', oninput: (e) => { st.day = e.target.value; } })),
      h('div', { class: 'grid2' }, fields),
      existing ? null : h('label', { class: 'toggle-row' },
        h('input', { type: 'checkbox', checked: true, onchange: (e) => { st.useWeight = e.target.checked; } }),
        h('span', { text: 'Guardar también el peso en mi historial de peso' })),
      h('div', { class: 'stack', style: { marginTop: '12px' } },
        h('button', { class: 'btn primary', onclick: () => {
          if (!DAY_RE.test(st.day) || st.day > todayKey()) { toast('Elegí una fecha válida.'); return; }
          const raw = { d: st.day };
          for (const f of BODY) if (v[f.k].trim()) raw[f.k] = v[f.k].replace(',', '.');
          const entry = sanitizeState({ body: [raw] }).body[0];
          if (!entry) { toast('Cargá al menos un valor válido.'); return; }
          const dropped = Object.keys(raw).length - Object.keys(entry).length;
          state.body = [...state.body.filter((e) => e.d !== entry.d), entry].sort((a, b) => (a.d < b.d ? -1 : 1)).slice(-730);
          if (!existing && st.useWeight && entry.kg) recordWeight(entry.kg, entry.d);
          syncLean(); save(); closeSheet();
          toast(dropped ? `Medición guardada (${dropped} valor${dropped > 1 ? 'es' : ''} fuera de rango no se guardó)` : 'Medición guardada');
        } }, 'Guardar'),
        existing ? h('button', { class: 'btn danger', onclick: () => {
          state.body = state.body.filter((e) => e.d !== existing.d);
          syncLean(); save(); closeSheet(); toast('Medición eliminada');
        } }, 'Eliminar') : null),
      h('p', { class: 'small muted center', text: 'Revisá que los números coincidan con la app de tu balanza.' })));
  }

  async function importBodyScreenshot(file) {
    if (!navigator.onLine) { toast('Necesitás conexión para leer la captura.'); return; }
    let tiles;
    try { tiles = await imageToTiles(file); } catch (e) { toast(e.message || 'No se pudo procesar la imagen.'); return; }
    const ctrl = new AbortController();
    inflight = ctrl;
    const timer = setTimeout(() => ctrl.abort(), CONFIG.requestTimeoutMs);
    openSheet('Leyendo la captura…', h('div', { class: 'analyzing' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }),
      h('div', { class: 'muted', text: 'La IA está leyendo los valores de tu balanza…' })),
    { persistent: true, onClose: () => { if (inflight === ctrl) { inflight = null; ctrl.abort(); } } });
    try {
      const res = await fetch(CONFIG.bodyUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ images: tiles }),
        signal: ctrl.signal, credentials: 'same-origin', cache: 'no-store',
      });
      let data = null;
      try { data = await res.json(); } catch (_) { /* no JSON */ }
      if (!res.ok) throw new Error((data && data.error) || `Error del servidor (${res.status}).`);
      if (inflight !== ctrl) return;
      const vals = { d: data && data.fecha };
      let n = 0;
      for (const f of BODY) if (data && typeof data[f.api] === 'number') { vals[f.k] = data[f.api]; n++; }
      if (!n) { closeSheet(); toast((data && data.nota) || 'No encontré valores de una balanza en la captura.', 4000); return; }
      openBodyReview(vals, null, `Leí ${n} valores${data.nota ? ': ' + data.nota : '.'} Revisalos antes de guardar.`);
    } catch (e) {
      if (inflight !== ctrl) return;
      closeSheet();
      toast(e.name === 'AbortError' ? 'Tardó demasiado. Probá de nuevo.' : (e.message || 'No se pudo leer la captura.'), 4000);
    } finally {
      clearTimeout(timer);
      if (inflight === ctrl) inflight = null;
    }
  }

  /* ---------------- ¿Qué cocino con lo que tengo? ---------------- */
  // Parte orientativa de la meta diaria para cada comida; se usa el menor entre esto y lo que queda hoy.
  const MEAL_SHARE = { desayuno: 0.25, almuerzo: 0.35, merienda: 0.15, cena: 0.3, snack: 0.1 };
  function mealBudget(mealId) {
    const tg = state.targets, eaten = totals(dayItems(todayKey())), sh = MEAL_SHARE[mealId] || 0.25;
    const cap = (goal, done) => Math.max(0, Math.round(Math.min(goal - done, goal * sh)));
    return { kcal: cap(tg.kcal, eaten.kcal), p: cap(tg.p, eaten.p), c: cap(tg.c, eaten.c), f: cap(tg.f, eaten.f) };
  }

  function renderFridge() {
    const st = ui.fridge || (ui.fridge = { meal: mealByTime(), text: '', photo: null });
    const sel = { value: st.meal };
    const budgetEl = h('div', { class: 'small muted' });
    const go = h('button', { class: 'btn primary', onclick: () => suggestFromFridge(st) }, 'Proponer recetas');
    const drawBudget = () => {
      const b = mealBudget(st.meal);
      budgetEl.textContent = b.kcal >= 100
        ? `Para ${mealOf(st.meal).label.toLowerCase()}: hasta ${fmt(b.kcal)} kcal, buscando ${fmt(b.p)} g de proteína. Ya incluye tu déficit.`
        : 'Ya casi llegaste a tu meta de hoy: no queda margen para otra comida.';
      go.disabled = b.kcal < 100;
    };
    drawBudget();
    const photoBox = h('div');
    const drawPhoto = () => photoBox.replaceChildren(...(st.photo ? [h('div', { class: 'thumb-row' },
      h('img', { class: 'thumb', src: st.photo.preview, alt: 'Foto de tus alimentos' }),
      h('button', { class: 'btn ghost', type: 'button', onclick: () => { st.photo = null; drawPhoto(); } }, 'Quitar foto'))] : []));
    drawPhoto();
    const fileIn = h('input', { type: 'file', accept: 'image/*', capture: 'environment', 'aria-label': 'Sacar foto de tus alimentos',
      onchange: async (e) => {
        const f = e.target.files && e.target.files[0];
        if (!f) return;
        try { st.photo = await fileToJpegBase64(f); drawPhoto(); } catch (err) { toast(err.message || 'No se pudo procesar la imagen.'); }
      } });
    const ideas = ui.ideas;
    return [
      h('section', { class: 'card', 'aria-label': 'Qué cocino con lo que tengo' },
        h('h3', { text: '¿Qué cocino con lo que tengo?' }),
        budgetEl,
        h('div', { style: { marginTop: '10px' } }, mealChips(sel, (id) => { st.meal = id; drawBudget(); })),
        h('label', { class: 'field' }, h('span', { text: 'Alimentos que tenés' }),
          h('textarea', { class: 'input', maxlength: 400, rows: 2, placeholder: 'Ej.: huevos, arroz, atún, tomate, queso cremoso', 'aria-label': 'Alimentos disponibles', oninput: (e) => { st.text = e.target.value; } }, st.text)),
        h('label', { class: 'btn secondary file-btn' }, '📷 Foto de la heladera o alacena', fileIn),
        photoBox,
        h('div', { style: { marginTop: '10px' } }, go)),
      ideas ? h('div', { class: 'section-lbl', text: `Ideas para ${mealOf(ideas.meal).label.toLowerCase()}` }) : null,
      ideas && ideas.note ? h('div', { class: 'note', text: ideas.note }) : null,
      ideas ? ideas.options.map(planMealCard) : null,
      ideas && ideas.shopping.length ? h('section', { class: 'card', 'aria-label': 'Te faltaría' },
        h('h3', { text: 'Te faltaría comprar' }), h('ul', { class: 'ing' }, ideas.shopping.map((t) => h('li', { text: t })))) : null,
    ];
  }

  async function suggestFromFridge(st) {
    const text = st.text.trim();
    if (!st.photo && text.length < 3) { toast('Sacale una foto a tus alimentos o escribí qué tenés.'); return; }
    if (!navigator.onLine) { toast('Necesitás conexión para pedir ideas.'); return; }
    const b = mealBudget(st.meal);
    if (b.kcal < 100) { toast('No queda margen de calorías para otra comida hoy.'); return; }
    const ctrl = new AbortController();
    inflight = ctrl;
    const timer = setTimeout(() => ctrl.abort(), CONFIG.requestTimeoutMs);
    openSheet('Pensando recetas…', h('div', { class: 'analyzing' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }),
      h('div', { class: 'muted', text: 'La IA mira lo que tenés y arma opciones con tu proteína…' })),
    { persistent: true, onClose: () => { if (inflight === ctrl) { inflight = null; ctrl.abort(); } } });
    try {
      const res = await fetch(CONFIG.planUrl, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ctrl.signal, credentials: 'same-origin', cache: 'no-store',
        body: JSON.stringify({ modo: 'heladera', momento: st.meal, kcal: Math.min(3000, b.kcal), p: Math.min(500, b.p), c: Math.min(900, b.c), f: Math.min(400, b.f),
          disponibles: text || undefined, image: st.photo ? st.photo.base64 : undefined, preferencias: (state.plan && state.plan.prefs) || undefined }),
      });
      let data = null;
      try { data = await res.json(); } catch (_) { /* no JSON */ }
      if (!res.ok) throw new Error((data && data.error) || `Error del servidor (${res.status}).`);
      if (inflight !== ctrl) return;
      const clean = sanitizeState({ plan: { meals: ((data && data.comidas) || []).map((m) => ({ meal: st.meal, name: m.nombre, kcal: m.kcal, p: m.proteina, c: m.carbohidratos, f: m.grasas, ingredients: m.ingredientes, steps: m.preparacion })) } }).plan;
      if (!clean) { closeSheet(); toast((data && data.nota) || 'No identifiqué alimentos. Probá con otra foto o escribí la lista.', 4000); return; }
      ui.ideas = { meal: st.meal, options: clean.meals, note: String((data && data.nota) || '').slice(0, 240), shopping: ((data && data.lista_compras) || []).map((t) => String(t).slice(0, 80)).slice(0, 20) };
      closeSheet(); toast('Ideas listas');
    } catch (e) {
      if (inflight !== ctrl) return;
      closeSheet();
      toast(e.name === 'AbortError' ? 'Tardó demasiado. Probá de nuevo.' : (e.message || 'No se pudieron pedir ideas.'), 4000);
    } finally {
      clearTimeout(timer);
      if (inflight === ctrl) inflight = null;
    }
  }

  /* ---------------- Ajustes ---------------- */
  function renderSettings() {
    const tg = state.targets, p = state.profile;
    const goal = GOALS.find((g) => g.id === p.goal);
    const act = ACTIVITY.find((a) => a.id === p.activity);
    const row = (label, opts = {}) => h(opts.file ? 'label' : 'button', { class: 'list-row' + (opts.danger ? ' danger' : ''), onclick: opts.onclick || null },
      h('span', null, label, opts.sub ? h('div', { class: 'small muted', text: opts.sub }) : null),
      opts.danger ? null : h('span', { class: 'chev', 'aria-hidden': 'true', text: '›' }), opts.file || null);

    const importInput = h('input', { type: 'file', accept: 'application/json,.json', 'aria-label': 'Importar copia', onchange: (e) => importData(e.target.files && e.target.files[0]) });

    return h('main', { class: 'screen' },
      h('header', { class: 'topbar' }, h('h1', { text: 'Ajustes' })),
      h('div', { class: 'card' },
        h('div', { class: 'small muted', style: { marginBottom: '8px' }, text: tg.manual ? 'Meta diaria (ajustada a mano)' : 'Meta diaria (calculada)' }),
        h('div', { class: 'targets' },
          h('div', null, h('b', { text: fmt(tg.kcal) }), h('span', { class: 'small muted', text: 'kcal' })),
          h('div', null, h('b', { text: fmt(tg.p) }), h('span', { class: 'small muted' }, h('i', { class: 'dot p' }), 'prot')),
          h('div', null, h('b', { text: fmt(tg.c) }), h('span', { class: 'small muted' }, h('i', { class: 'dot c' }), 'carb')),
          h('div', null, h('b', { text: fmt(tg.f) }), h('span', { class: 'small muted' }, h('i', { class: 'dot f' }), 'grasa')))),
      h('div', { class: 'section-lbl', text: 'Perfil y metas' }),
      h('div', { class: 'list' },
        row('Editar perfil', { sub: `${goal.label} peso · ${fmt(p.weight)} kg · ${act.label}`, onclick: () => openProfileSheet() }),
        row('Pegar peso de Apple Salud', { sub: 'Usa el peso que copió tu Atajo de iOS', onclick: pasteWeight }),
        row('Ajustar metas a mano', { sub: 'Calorías y macros personalizados', onclick: openTargetsSheet }),
        tg.manual ? row('Volver a la meta calculada', { onclick: () => { state.targets = calcTargets(p); save(); render(); toast('Meta recalculada'); } }) : null),
      h('div', { class: 'section-lbl', text: 'Tus datos' }),
      h('div', { class: 'list' },
        row('Exportar copia de seguridad', { sub: 'Descarga un archivo .json', onclick: exportData }),
        row('Importar copia de seguridad', { sub: 'Reemplaza los datos actuales', file: importInput }),
        row('Borrar todos los datos', { danger: true, onclick: confirmWipe })),
      h('div', { class: 'section-lbl', text: 'Instalar en el iPhone' }),
      h('div', { class: 'card small' },
        h('p', { style: { marginTop: 0 } }, 'En Safari tocá el botón ', h('b', { text: 'Compartir' }), ' y elegí ', h('b', { text: 'Agregar a inicio' }), '. Bocado se abre a pantalla completa, como una app.')),
      h('div', { class: 'section-lbl', text: 'Privacidad' }),
      h('div', { class: 'card small muted' },
        h('p', { style: { marginTop: 0 } }, 'Tu perfil y tu diario se guardan solo en este dispositivo: no hay cuentas ni base de datos en el servidor. Si borrás los datos de Safari, se pierden; usá la copia de seguridad.'),
        h('p', null, 'Las fotos se achican y se les quitan los metadatos (como la ubicación) antes de enviarlas. Se usan solo para estimar la comida con IA y el servidor no las guarda.'),
        h('p', { style: { marginBottom: 0 } }, 'Bocado no es un dispositivo médico y sus estimaciones son aproximadas. Antes de cambiar tu dieta o tu medicación, consultá con un profesional de la salud.')),
      !storageOk ? h('p', { class: 'small center', style: { color: 'var(--danger)' }, text: 'Atención: este navegador no está guardando datos (¿navegación privada?).' }) : null);
  }

  /** Peso en kg desde un texto como "80,4 kg", "80.4" o "176 lb". Fuera de 30–300 kg → null. */
  function parseWeight(text) {
    const m = String(text || '').match(/\d{2,3}(?:[.,]\d+)?/);
    const lb = /\b(lb|lbs|libras?)\b/i.test(text) ? 0.45359237 : 1;
    const w = m ? Math.round(parseFloat(m[0].replace(',', '.')) * lb * 10) / 10 : NaN;
    return w >= 30 && w <= 300 ? w : null;
  }

  /** Lee el peso que dejó un Atajo de iOS en el portapapeles y abre el perfil para revisarlo antes de guardar. */
  async function pasteWeight() {
    let w = null;
    try { w = parseWeight(await navigator.clipboard.readText()); } catch (_) { /* sin permiso o sin API */ }
    if (w === null) { toast('No encontré un peso válido en el portapapeles. Corré el Atajo y probá de nuevo.'); return; }
    openProfileSheet({ ...state.profile, weight: w });
    toast(`Peso de Salud: ${String(w).replace('.', ',')} kg. Revisá y guardá.`);
  }

  function openProfileSheet(initial) {
    openSheet('Editar perfil', profileForm(initial || state.profile, (profile) => {
      state.profile = { ...state.profile, ...profile };
      state.targets = calcTargets(state.profile);
      recordWeight(profile.weight);
      save(); closeSheet(); toast('Perfil y meta actualizados');
    }, 'Guardar'));
  }

  function openTargetsSheet() {
    const t = { ...state.targets };
    const kcalInfo = h('p', { class: 'small muted' });
    const upd = () => { const m = t.p * 4 + t.c * 4 + t.f * 9; kcalInfo.textContent = `Los macros suman ${fmt(m)} kcal (${t.kcal ? fmt((m / t.kcal) * 100) : 0}% de la meta).`; };
    const f = (key, label, lo, hi) => h('label', { class: 'field' }, h('span', { text: label }),
      h('input', { class: 'input', inputmode: 'numeric', value: String(Math.round(t[key])), oninput: (e) => { t[key] = num(e.target.value, 0, hi); upd(); }, 'data-lo': lo }));
    upd();
    openSheet('Metas personalizadas', h('div', null,
      f('kcal', 'Calorías diarias (kcal)', 800, 6000),
      h('div', { class: 'grid2' }, f('p', 'Proteína (g)', 0, 500), f('c', 'Carbohidratos (g)', 0, 900)),
      f('f', 'Grasas (g)', 0, 400),
      kcalInfo,
      h('button', { class: 'btn primary', onclick: () => {
        if (t.kcal < 800) { toast('La meta no puede ser menor a 800 kcal.'); return; }
        state.targets = { ...t, manual: true };
        save(); closeSheet(); toast('Metas guardadas');
      } }, 'Guardar metas')));
  }

  function exportData() {
    const blob = new Blob([JSON.stringify({ app: 'bocado', exportedAt: new Date().toISOString(), ...state }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: `bocado-copia-${todayKey()}.json` });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('Copia exportada');
  }

  async function importData(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { toast('El archivo es demasiado grande.'); return; }
    try {
      const data = JSON.parse(await file.text());
      if (!data || data.app !== 'bocado') throw new Error('No parece una copia de Bocado.');
      const clean = sanitizeState(data);
      if (!clean.profile) throw new Error('La copia no tiene un perfil válido.');
      state = clean;
      save(); render(); toast('Copia importada');
    } catch (e) {
      toast(e.message && !e.message.includes('JSON') ? e.message : 'El archivo no es válido.');
    }
  }

  function confirmWipe() {
    openSheet('¿Borrar todo?', h('div', { class: 'stack' },
      h('p', { text: 'Se eliminan tu perfil, tus metas y todo el diario de este dispositivo. No se puede deshacer.' }),
      h('button', { class: 'btn danger', onclick: () => {
        try { localStorage.removeItem(CONFIG.storageKey); } catch (_) { /* nada */ }
        state = emptyState(); ui.tab = 'hoy'; ui.day = todayKey();
        closeSheet(); toast('Datos borrados');
      } }, 'Sí, borrar todo'),
      h('button', { class: 'btn secondary', onclick: () => closeSheet() }, 'Cancelar')));
  }

  /* ---------------- Inicio ---------------- */
  // Si la app queda abierta y cambia el día, volver a "hoy" al regresar.
  let lastToday = todayKey();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && todayKey() !== lastToday) {
      if (ui.day === lastToday) ui.day = todayKey();
      lastToday = todayKey();
      if (!$sheetRoot.childElementCount) render();
    }
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }

  render();
})();
