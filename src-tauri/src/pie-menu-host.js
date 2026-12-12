function installCatstellaPie(config, env = globalThis) {
  const radius = 160;
  const deadZone = 38;
  const pageSize = 6;
  const directions = [[0, -1], [1, 0], [0, 1], [-1, 0]];
  const categories = ["模型", "指令", "提示词", "猫星"];
  const ranks = ["off", "minimal", "low", "medium", "high", "very-high", "max", "auto"];
  const levelLabels = {off:"关闭", minimal:"极低", low:"低", medium:"中", high:"高", "very-high":"极高", max:"最高", auto:"自动"};
  const modelSelector = '[data-testid="model-selector-trigger"]';
  const thinkingSelector = ':is([data-testid="thinking-selector-trigger"],[data-testid="thinking-level-selector-trigger"],[data-testid="thinking-intensity-selector-trigger"])';
  const composerSelector = ':is(.surface-composer,[data-testid="chat-composer"],[data-testid="composer"])';
  const editorSelector = ':is(textarea,input[type="text"],[contenteditable="true"],[data-lexical-editor="true"])';
  const rowSelector = ':is([role="option"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[data-testid="model-option"],[data-testid="thinking-option"])';
  const key = "__catstellaPieMenu";

  function hit(dx, dy) {
    const distance = Math.hypot(dx, dy);
    if (distance <= deadZone || distance > radius) return -1;
    return (Math.round((Math.atan2(dy, dx) + Math.PI / 2) / (Math.PI / 2)) + 4) % 4;
  }

  function sector(index) {
    const from = -Math.PI / 2 + (index - 0.5) * Math.PI / 2;
    const to = from + Math.PI / 2;
    const point = (r, a) => [radius + r * Math.cos(a), radius + r * Math.sin(a)].join(" ");
    return "M" + point(radius, from) + " A160 160 0 0 1 " + point(radius, to) +
      " L" + point(deadZone, to) + " A38 38 0 0 0 " + point(deadZone, from) + " Z";
  }

  function panelPosition(x, y, category, width, height, boxWidth, boxHeight) {
    const [dx, dy] = directions[category];
    const margin = Math.min(8, width / 2, height / 2);
    const gap = radius + 8;
    const clip = (value, size, edge) => Math.max(margin, Math.min(value, edge - size - margin));
    let left = x + (dx > 0 ? gap : dx < 0 ? -gap - boxWidth : -boxWidth / 2);
    let top = y + (dy > 0 ? gap : dy < 0 ? -gap - boxHeight : -boxHeight / 2);
    if (dx && (left < margin || left + boxWidth > width - margin)) {
      const other = dx > 0 ? x - gap - boxWidth : x + gap;
      if (other >= margin && other + boxWidth <= width - margin) left = other;
      else {
        left = x + (dx > 0 ? 20 : -boxWidth - 20);
        top = y > height / 2 ? y - boxHeight - 30 : y + 30;
      }
    }
    if (dy && (top < margin || top + boxHeight > height - margin)) {
      const other = dy > 0 ? y - gap - boxHeight : y + gap;
      if (other >= margin && other + boxHeight <= height - margin) top = other;
      else {
        top = y + (dy > 0 ? 20 : -boxHeight - 20);
        left = x > width / 2 ? x - boxWidth - 30 : x + 30;
      }
    }
    return {left: clip(left, boxWidth, width), top: clip(top, boxHeight, height)};
  }

  function inCorridor(point, anchor, bounds) {
    if (!anchor || !bounds) return false;
    const x = Math.max(bounds.left + 4, Math.min(anchor.x, bounds.right - 4));
    const y = Math.max(bounds.top + 4, Math.min(anchor.y, bounds.bottom - 4));
    const dx = x - anchor.x, dy = y - anchor.y;
    const divisor = dx * dx + dy * dy;
    if (!divisor) return false;
    const t = ((point.x - anchor.x) * dx + (point.y - anchor.y) * dy) / divisor;
    return t >= 0 && t <= 1 && Math.hypot(point.x - anchor.x - t * dx, point.y - anchor.y - t * dy) < 24;
  }

  const modelKey = (value) => String(value).trim().replace(/\s+/g, " ").toLowerCase();
  function modelInfo(source) {
    const label = String(source || "").replace(/[\u200b-\u200f\u2060\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim()
      .replace(/^.*?(?:current:|当前[：:])\s*/i, "")
      .replace(/[\s.!。:：,，;；–—|·(\[（-]*(?:applies\s+to\s*(?:[\/／]btw\b|(?:all |new )?messages?\b)|takes effect (?:after|on)\b).*$/i, "");
    const match = label.match(/(?:\(\s*|\b)(extra\s+high|very\s+high|xhigh|minimal|medium|extended|max(?:imum)?|high|low|off|none|auto)(?:\s+thinking)?(?:\s*\)|\b)|(?:思考(?:强度)?\s*[：:]\s*)?(极低|极高|最高|自动|关闭)(?=\s|[）)]|$)|(?:思考(?:强度)?\s*[：:]\s*)(低|中|高)/i);
    const word = match?.slice(1).find(Boolean)?.toLowerCase().replace(/\s+/g, " ");
    const thinking = ({
      "extra high":"very-high", "very high":"very-high", xhigh:"very-high", extended:"high", maximum:"max",
      none:"off", "极低":"minimal", "极高":"very-high", "最高":"max", "自动":"auto", "关闭":"off",
      "低":"low", "中":"medium", "高":"high",
    })[word] || word || null;
    let model = match ? (label.slice(0, match.index) + " " + label.slice(match.index + match[0].length)).trim() : label;
    model = model.replace(/\s*[-–—·:：]\s*$/, "").replace(/^[（(]|[）)]$/g, "").replace(/^Orchestrator\s+/i, "").trim();
    return {model, thinking};
  }

  function thinkingFor(strategy, wanted, current, target, history, available) {
    const desired = strategy === "pair" ? wanted : strategy === "restore" ? history[modelKey(target)] || current : current;
    if (!available.length) return null;
    if (available.includes(desired)) return desired;
    if (!desired && available.includes("auto")) return "auto";
    const rank = (value) => value === "auto" || !ranks.includes(value) ? 3 : ranks.indexOf(value);
    return available.slice().sort((a, b) => {
      const difference = Math.abs(rank(a) - rank(desired)) - Math.abs(rank(b) - rank(desired));
      return difference || rank(a) - rank(b);
    })[0];
  }

  function insertAt(value, selectionEnd, text, multiline = true) {
    const at = Math.max(0, Math.min(value.length, selectionEnd));
    const separator = multiline ? "\n" : " ";
    const before = at > 0 && !(multiline ? /[\r\n]/ : /\s/).test(value[at - 1]) ? separator : "";
    const after = at < value.length && !(multiline ? /[\r\n]/ : /\s/).test(value[at]) ? separator : "";
    return {at, text: before + text + after};
  }

  function shortcutAllowed(event, option, composing) {
    return event.code === option && event.altKey && !event.ctrlKey && !event.shiftKey && !event.metaKey &&
      !event.getModifierState?.("AltGraph") && !event.repeat && !event.isComposing && event.keyCode !== 229 && !composing;
  }

  if (!config) return {hit, sector, panelPosition, inCorridor, modelInfo, thinkingFor, insertAt, shortcutAllowed};
  const doc = env.document;
  if (!doc?.body) return false;
  if (env[key]) {
    env[key].configure(config);
    return true;
  }
  const life = new env.AbortController();
  let held, pointer, wheel, menu, ring, panel, shadow, toast, lease, toastTimer, job;
  let composing = false;
  let rightCanceledAt = -Infinity;
  let modelMemory = new Map();
  let levelMemory = [];
  const actions = [];
  const learned = new Map();
  const observed = new Map();
  const baseSlash = ["/plan", "/compact", "/grill-me", "/learn", "/btw"];

  const visible = (node) => node?.isConnected && node.getClientRects().length && env.getComputedStyle(node).visibility !== "hidden";
  const unique = (nodes) => {
    const candidates = [...nodes].filter(visible);
    return candidates.length === 1 ? candidates[0] : null;
  };
  const label = (node) => node?.getAttribute("aria-label") || node?.innerText || "";
  const selectedButton = () => {
    const scoped = [...doc.querySelectorAll(modelSelector)].filter(visible);
    return scoped.length === 1 ? scoped[0] : scoped.find((el) => el.closest(composerSelector)?.contains(doc.activeElement));
  };
  const editing = (node) => node?.matches?.('input,textarea,select,[role="textbox"]') || node?.isContentEditable;
  const targetEditor = () => {
    const nodes = [...doc.querySelectorAll(composerSelector + " " + editorSelector)]
      .filter((el) => !el.closest(".monaco-editor,.cm-editor,.xterm,[role=dialog]") && !el.disabled && !el.readOnly);
    const active = doc.activeElement;
    return nodes.find((el) => visible(el) && (el === active || el.contains(active))) || unique(nodes);
  };
  const selectedThinking = (model) => {
    const root = model?.closest(composerSelector) || doc;
    return unique(root.querySelectorAll(thinkingSelector));
  };
  const buttonThinking = (node) => {
    const direct = modelInfo(label(node)).thinking;
    if (direct) return direct;
    return Object.keys(levelLabels).find((level) => levelLabels[level] === label(node).trim()) || null;
  };
  const currentModel = () => {
    const button = selectedButton();
    const aria = button?.getAttribute("aria-label") || "";
    const info = modelInfo(/(?:current:|当前[：:])/i.test(aria) ? aria : button?.innerText);
    const thinking = buttonThinking(selectedThinking(button)) || info.thinking;
    return {model: info.model, thinking};
  };

  function remember({model,thinking}) {
    if (!model || !ranks.includes(thinking) || model.length > 96) return;
    const id = modelKey(model);
    if ((learned.get(id) || config.history?.[id]) === thinking) return;
    if (!learned.has(id) && learned.size === 32) learned.delete(learned.keys().next().value);
    learned.set(id,thinking);
    if (!observed.has(id) && observed.size === 8) observed.delete(observed.keys().next().value);
    observed.set(id,thinking);
  }

  function popupFor(trigger, previous) {
    const id = trigger.getAttribute("aria-controls") || trigger.getAttribute("aria-owns");
    if (id) {
      const controlled = doc.getElementById(id);
      if (visible(controlled)) return controlled;
    }
    const popups = [...doc.querySelectorAll('[role="menu"],[role="listbox"]')].filter(visible);
    if (previous) return unique(popups.filter(pop => !previous.has(pop)));
    return null;
  }

  function pickerRows(popup) {
    return [...popup.querySelectorAll(rowSelector)]
      .filter(node => visible(node) && !node.disabled && node.getAttribute("aria-disabled") !== "true" && !node.closest("form " + editorSelector));
  }

  function captureChoices(trigger, popup) {
    if (!popup) return [];
    const actions = pickerRows(popup).map((node) => ({node, ...modelInfo(label(node))}));
    if (trigger.matches(modelSelector)) {
      const available = new Map();
      for (const {model, thinking} of actions) {
        if (!model || !/[\p{Letter}]/u.test(model) || model.length > 96) continue;
        const list = available.get(modelKey(model)) || {model, levels:new Set()};
        if (thinking) list.levels.add(thinking);
        available.set(modelKey(model), list);
      }
      if (available.size) modelMemory = available;
    } else {
      levelMemory = [...new Set(actions.map(({node}) => buttonThinking(node)).filter(Boolean))];
    }
    return actions;
  }

  function observeOpenPicker() {
    for (const trigger of [selectedButton(), selectedThinking(selectedButton())]) {
      if (trigger?.getAttribute("aria-expanded") === "true") captureChoices(trigger, popupFor(trigger));
    }
  }

  function mount() {
    if (wheel?.isConnected) return;
    wheel = doc.createElement("div");
    wheel.dataset.catstellaPie = "active";
    shadow = wheel.attachShadow({mode:"open"});
    const style = doc.createElement("style");
    style.textContent = [
      ":host{position:fixed;inset:0;pointer-events:none;z-index:2147483647;color:#f3f2f7;font:13px/1.45 Inter,Segoe UI,Microsoft YaHei UI,sans-serif}",
      "[hidden]{display:none!important}svg,.panel,.toast{position:fixed}svg{width:320px;height:320px;overflow:hidden}",
      ".slice{fill:#22202b;stroke:#504963;stroke-width:1;opacity:.94;transition:opacity 100ms ease}",
      ".on .slice{fill:#493869;stroke:#bda3f8;opacity:1}.glyph{fill:none;stroke:#bda3f8;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}.on .glyph{stroke:#fff}",
      "text{fill:#f3f2f7;text-anchor:middle;dominant-baseline:central;font-weight:600}.num{fill:#b5afc6;font:11px Segoe UI,sans-serif}.on .num{fill:#e9deff}",
      "circle{fill:#17161e;stroke:#504963}.center{fill:#c3bed1;font-size:11px}svg.ready .center{fill:#fff}svg.ready circle{fill:#5a3c8f;stroke:#bda3f8}",
      ".panel,.toast{box-sizing:border-box;background:#191820;border:1px solid #4b4761;border-radius:16px;padding:8px;box-shadow:0 8px 22px #100d194d}",
      ".panel{pointer-events:auto;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;width:min(224px,calc(100vw - 16px));max-height:calc(100vh - 16px)}",
      ".panel b{display:block;padding:3px 7px 5px;color:#d3c2ff}.panel button{display:block;box-sizing:border-box;width:100%;margin:3px 0;border:1px solid transparent;text-align:left;color:inherit;background:#2a2836;border-radius:9px;padding:6px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:inherit}",
      ".panel button::before{content:attr(data-key);display:inline-block;min-width:18px;text-align:center;margin-right:9px;font:11px/18px Segoe UI,sans-serif;color:#c5bfd6;background:#39364a;border-radius:5px}",
      ".panel button.on{border-color:#bda3f8;background:#493869}.panel button.on::before{background:#ceb9ff;color:#191820}.panel small{display:block;padding:4px 7px 1px;color:#b5afc6}",
      ".toast{bottom:16px;right:16px;max-width:calc(100vw - 32px)}",
      "@media(prefers-reduced-motion:reduce){.slice{transition:none}} :host([data-reduced-motion]) .slice{transition:none}",
    ].join("\n");
    ring = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    ring.setAttribute("viewBox", "0 0 320 320");
    ring.setAttribute("aria-hidden", "true");
    ring.hidden = true;
    ring.setAttribute("hidden", "");
    panel = doc.createElement("div");
    panel.className = "panel";
    panel.hidden = true;
    toast = doc.createElement("div");
    toast.className = "toast";
    toast.hidden = true;
    toast.setAttribute("role", "status");
    shadow.append(style, ring, panel, toast);
    doc.body.append(wheel);
  }

  function note(text) {
    if (life.signal.aborted) return;
    mount();
    toast.textContent = text;
    toast.hidden = false;
    env.clearTimeout(toastTimer);
    toastTimer = env.setTimeout(() => { toast.hidden = true; }, 2300);
  }

  function svg(name, attrs, text) {
    const el = doc.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attrs).forEach(([attr, val]) => el.setAttribute(attr, val));
    if (text) el.textContent = text;
    return el;
  }

  function buildRing() {
    const glyphs = [
      "M12 2 2 7l10 5 10-5ZM2 12l10 5 10-5M2 17l10 5 10-5",
      "M4 6l6 6-6 6M12 18h8",
      "M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM8 9h8M8 13h5",
      "M3 11V3l6 4a12 12 0 0 1 6 0l6-4v8c2 8-3 10-9 10S1 19 3 11ZM8 12v2m8-2v2m-5 2h2"
    ];
    const elements = categories.map((name, index) => {
      const [dx, dy] = directions[index];
      const x = radius + 98*dx, y = radius + 98*dy;
      const group = svg("g",{});
      group.append(svg("path",{d:sector(index),class:"slice"}),
        svg("path",{class:"glyph",d:glyphs[index],transform:"translate(" + (x-12) + " " + (y-23) + ")"}),
        svg("text",{x,y:y+14}, name),
        svg("text",{x:radius+140*dx,y:radius+140*dy,class:"num"}, String(index+1)));
      return group;
    });
    ring.replaceChildren(...elements, svg("circle",{cx:160,cy:160,r:37}),
      svg("text",{x:160,y:160,class:"center"},"松手取消"));
  }

  function updateCenter() {
    const ready = menu.leaf >= 0;
    ring.classList.toggle("ready", ready);
    ring.lastElementChild.textContent = ready ? "松手确认" : "松手取消";
  }

  function candidates(category) {
    if (category === 0) {
      const list = [...modelMemory.values()];
      const current = currentModel();
      if (current.model && !list.some(({model}) => modelKey(model) === modelKey(current.model))) {
        list.unshift({model:current.model,levels:new Set()});
      }
      const rows = list.flatMap(({model,levels}) => {
        if (config.strategy !== "pair") return [{kind:"model", label:model, model}];
        const choices = levels.size ? [...levels] : levelMemory.length ? levelMemory : ["low","medium","high","auto"];
        return choices.map(thinking => ({kind:"model",label:model + " · " + levelLabels[thinking],model,thinking}));
      });
      return [{kind:"discover",label:"读取宿主可用模型"}, ...rows];
    }
    if (category === 1) return [...new Set([...baseSlash, ...(config.slash || [])])]
      .map(text => ({kind:"insert",label:text,text}));
    if (category === 2) return (config.prompts || []).map(({title,body}) => ({kind:"insert",label:title,text:body}));
    return [["settings","打开猫星设置"],["wallpaper","下一张壁纸"],["quota","刷新额度"],["skin","切换宿主皮肤"]]
      .map(([action,label]) => ({kind:"native",action,label}));
  }

  function drawPanel() {
    if (menu.category < 0) { panel.hidden = true; return; }
    const rows = menu.rows.slice(menu.page * pageSize, (menu.page + 1) * pageSize);
    const heading = doc.createElement("b");
    heading.textContent = categories[menu.category];
    const buttons = rows.map((leaf, index) => {
      const button = doc.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.dataset.pieLeaf = String(index);
      button.dataset.key = String(index + 1);
      button.textContent = leaf.label;
      button.title = leaf.label;
      button.classList.toggle("on", index === menu.leaf);
      return button;
    });
    const hint = doc.createElement("small");
    hint.textContent = !rows.length ? "暂无预设" : menu.pages > 1 ?
      (menu.page + 1) + "/" + menu.pages + " · 滚轮或 0 翻页" : "移动鼠标或按数字划选";
    panel.replaceChildren(heading, ...buttons, hint);
    panel.hidden = false;
    const {width,height} = panel.getBoundingClientRect();
    const position = panelPosition(menu.x,menu.y,menu.category,env.innerWidth,env.innerHeight,width,height);
    panel.style.left = position.left + "px";
    panel.style.top = position.top + "px";
  }

  function openCategory(category, point) {
    menu.category = category;
    menu.rows = category < 0 ? [] : candidates(category);
    menu.page = 0;
    menu.pages = Math.max(1, Math.ceil(menu.rows.length / pageSize));
    menu.anchor = point;
    menu.leaf = -1;
    if (!ring.childElementCount) buildRing();
    categories.forEach((_, i) => ring.children[i].classList.toggle("on", i === category));
    updateCenter();
    drawPanel();
  }

  function selectLeaf(index) {
    if (menu.leaf === index) return;
    menu.leaf = index;
    updateCenter();
    for (const button of panel.querySelectorAll("[data-pie-leaf]")) {
      button.classList.toggle("on", Number(button.dataset.pieLeaf) === index);
    }
  }

  function movePage(direction) {
    if (menu.pages < 2) return;
    menu.page = (menu.page + direction + menu.pages) % menu.pages;
    menu.leaf = -1;
    updateCenter();
    drawPanel();
  }

  function close() {
    menu = null;
    ring?.setAttribute("hidden", "");
    if (panel) panel.hidden = true;
  }

  function cancel(reset = false) {
    close();
    job?.abort();
    if (reset) held = null;
  }

  const keepEvent = (event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  function mouseMoved(event) {
    if (!event.isTrusted || event.pointerType !== "mouse") return;
    pointer = {x:event.clientX,y:event.clientY};
    if (!menu) return;
    const leaf = event.composedPath().find(el => el.dataset?.pieLeaf !== undefined);
    if (leaf) { selectLeaf(Number(leaf.dataset.pieLeaf)); return; }
    selectLeaf(-1);
    const dx = pointer.x - menu.x, dy = pointer.y - menu.y;
    if (Math.hypot(dx,dy) <= deadZone) {
      if (menu.category !== -1) openCategory(-1);
      return;
    }
    const next = hit(dx,dy);
    if (next < 0 || inCorridor(pointer,menu.anchor,panel.hidden ? null : panel.getBoundingClientRect())) return;
    if (next !== menu.category) openCategory(next,pointer);
    else menu.anchor = pointer;
  }

  function keyDown(event) {
    if ((menu || job) && event.key === "Escape") {
      if (menu) keepEvent(event);
      cancel();
      return;
    }
    if (menu && event.isTrusted && /^Digit[0-9]$/.test(event.code)) {
      keepEvent(event);
      if (event.repeat || event.isComposing || composing) return;
      const number = Number(event.code.slice(-1));
      if (menu.category < 0 && number >= 1 && number <= 4) openCategory(number-1);
      else if (menu.category >= 0 && number === 0) movePage(1);
      else if (menu.category >= 0 && number >= 1 && number <= pageSize
        && menu.rows[menu.page * pageSize + number - 1]) selectLeaf(number-1);
      else selectLeaf(-1);
      return;
    }
    if (event.repeat && held === event.code) { keepEvent(event); return; }
    if (!event.isTrusted || held || job || !pointer || !shortcutAllowed(event,config.shortcut,composing)) return;
    const editor = targetEditor();
    if (event.composedPath().some(element => editing(element) && element !== editor && !editor?.contains(element))) return;
    held = event.code;
    keepEvent(event);
    observeOpenPicker();
    mount();
    wheel.toggleAttribute("data-reduced-motion", config.reducedMotion === true);
    menu = {...pointer, editor, category:-1, leaf:-1};
    ring.style.left = (menu.x - radius) + "px";
    ring.style.top = (menu.y - radius) + "px";
    ring.removeAttribute("hidden");
    openCategory(-1);
  }

  function keyUp(event) {
    if (event.key === "Alt" || event.key === "AltGraph") { if (menu) cancel(); return; }
    if (!event.isTrusted || event.code !== held) return;
    held = null;
    keepEvent(event);
    const leaf = menu?.leaf >= 0 ? menu.rows[menu.page * pageSize + menu.leaf] : null;
    const editor = menu?.editor;
    close();
    if (!leaf || !shortcutAllowed(event,config.shortcut,composing)) return;
    const controller = new env.AbortController();
    job = controller;
    env.queueMicrotask(async () => {
      try {
        if (!controller.signal.aborted && !doc.hidden && doc.hasFocus()) await execute(leaf, editor,controller.signal);
      } catch {
        if (!controller.signal.aborted) note("宿主操作未完成");
      } finally {
        if (job === controller) job = null;
      }
    });
  }

  const delay = (ms) => new Promise(resolve => env.setTimeout(resolve,ms));
  async function waitFor(check,signal) {
    for (let attempt=0; attempt<12 && !signal.aborted; attempt++) {
      const value = check();
      if (value) return value;
      await delay(35);
    }
    return null;
  }

  async function openPicker(trigger,signal) {
    if (!visible(trigger) || trigger.disabled || signal.aborted) return null;
    const previous = new Set([...doc.querySelectorAll('[role="menu"],[role="listbox"]')].filter(visible));
    const old = popupFor(trigger);
    if (old) return {popup:old, opened:false};
    trigger.click();
    const popup = await waitFor(() => popupFor(trigger,previous),signal);
    if (popup) return {popup, opened:true};
    if (signal.aborted || !visible(trigger) || trigger.getAttribute("aria-expanded") === "true") return null;
    trigger.dispatchEvent(new env.KeyboardEvent("keydown", {key:"Enter",code:"Enter",bubbles:true,cancelable:true}));
    const semanticPopup = await waitFor(() => popupFor(trigger,previous),signal);
    return semanticPopup ? {popup:semanticPopup, opened:true} : null;
  }

  async function chooseModel(leaf, signal) {
    const trigger = selectedButton();
    if (!trigger) return note("未找到当前宿主的模型选择器");
    const previous = currentModel();
    remember(previous);
    const picker = await openPicker(trigger,signal);
    if (!picker || signal.aborted) return note("未能识别宿主模型列表");
    const options = captureChoices(trigger,picker.popup);
    if (leaf.kind === "discover") {
      if (picker.opened && visible(picker.popup) && !signal.aborted) trigger.click();
      return note(modelMemory.size ? "已读取 " + modelMemory.size + " 个模型，再次打开轮盘选择" : "未找到可用模型");
    }
    const choices = options.filter(item => modelKey(item.model) === modelKey(leaf.model));
    if (!choices.length) {
      if (picker.opened && !signal.aborted) trigger.click();
      return note("目标模型已变化，请重新读取");
    }
    const history = Object.fromEntries([...Object.entries(config.history || {}), ...learned]);
    const available = choices.map(item => item.thinking).filter(Boolean);
    const wanted = thinkingFor(config.strategy,leaf.thinking,previous.thinking,leaf.model,history,available);
    const chosen = choices.find(item => item.thinking === wanted) || choices[0];
    if (signal.aborted || !visible(chosen.node)) return;
    chosen.node.click();
    const switched = await waitFor(() => {
      const info = currentModel();
      return modelKey(info.model) === modelKey(leaf.model) && (!chosen.thinking || info.thinking === chosen.thinking);
    },signal);
    if (!switched || signal.aborted) return note("未确认模型已切换");
    if (chosen.thinking) { remember(switched); return note(leaf.model + " · " + levelLabels[chosen.thinking]); }
    const control = selectedThinking(selectedButton());
    if (!control) return note(leaf.model + " · 当前宿主未提供可识别的思考档位");
    const levels = await openPicker(control,signal);
    if (!levels || signal.aborted) return note(leaf.model + " · 未能读取思考档位");
    const levelOptions = captureChoices(control,levels.popup);
    const target = thinkingFor(config.strategy,leaf.thinking,previous.thinking,leaf.model,history,levelMemory);
    const option = levelOptions.find(({node}) => buttonThinking(node) === target);
    if (option && !signal.aborted && visible(option.node)) {
      option.node.click();
      const changed = await waitFor(() => currentModel().thinking === target,signal);
      if (changed && !signal.aborted) { remember(currentModel()); return note(leaf.model + " · " + levelLabels[target]); }
    } else if (levels.opened && !signal.aborted) control.click();
    note(leaf.model + " · 未确认思考档位已切换");
  }

  function editorText(editor) {
    return typeof editor.value === "string" ? editor.value : editor.innerText || "";
  }

  async function insert(editor,text,signal) {
    if (!editor || targetEditor() !== editor || !visible(editor) || signal.aborted) {
      return note("未找到唯一可用的 Antigravity 输入框");
    }
    const original = editorText(editor);
    editor.focus();
    if (typeof editor.setRangeText === "function") {
      const addition = insertAt(original,editor.selectionEnd ?? original.length,text,editor.tagName !== "INPUT");
      editor.setRangeText(addition.text,addition.at,addition.at,"end");
      editor.dispatchEvent(new env.InputEvent("input",{bubbles:true,inputType:"insertText",data:addition.text}));
    } else if (editor.isContentEditable) {
      const selection = env.getSelection();
      if (!selection) return note("当前编辑器无法安全插入");
      const range = doc.createRange();
      range.selectNodeContents(editor);
      if (selection.rangeCount && editor.contains(selection.getRangeAt(0).endContainer)) {
        range.setEnd(selection.getRangeAt(0).endContainer,selection.getRangeAt(0).endOffset);
      }
      const offset = range.toString().length;
      range.collapse(false);
      selection.removeAllRanges();
      selection.addRange(range);
      const addition = insertAt(editor.textContent || "",offset,text);
      if (!doc.execCommand("insertText",false,addition.text)) return note("当前编辑器不支持安全插入");
    } else return note("当前编辑器不支持安全插入");
    if (!config.autoSend || original.trim()) return note("已填入输入框");
    await new Promise(resolve => env.requestAnimationFrame(resolve));
    const root = editor.closest(composerSelector);
    const send = root && unique(root.querySelectorAll('button:is([data-testid="send-button"],[data-testid="composer-send-button"],[data-testid="chat-send-button"],[aria-label="Send"],[aria-label="发送"])'));
    if (!signal.aborted && doc.hasFocus() && !doc.hidden && editor === targetEditor() && editorText(editor).trim() === text.trim()
      && send && !send.disabled && send.getAttribute("aria-disabled") !== "true") {
      send.click();
      return note("已发送");
    }
    note("已填入，待你确认发送");
  }

  async function execute(leaf,editor,signal) {
    if (leaf.kind === "native") {
      if (actions.length < 4) actions.push(leaf.action);
      return;
    }
    if (leaf.kind === "insert") return insert(editor,leaf.text,signal);
    return chooseModel(leaf,signal);
  }

  function destroy() {
    cancel(true);
    life.abort();
    env.clearTimeout(lease);
    env.clearTimeout(toastTimer);
    actions.length = 0;
    wheel?.remove();
    delete env[key];
  }

  function renew() {
    env.clearTimeout(lease);
    lease = env.setTimeout(destroy,14000);
  }

  const listen = (target,event,handler,options={}) => target.addEventListener(event,handler,{...options,signal:life.signal});
  listen(env,"pointermove",mouseMoved,{capture:true});
  listen(env,"pointerout",event => {
    if (event.pointerType === "mouse" && event.relatedTarget === null) { pointer = null; close(); }
  },{capture:true});
  listen(env,"keydown",keyDown,{capture:true});
  listen(env,"keyup",keyUp,{capture:true});
  listen(env,"compositionstart",() => { composing = true; cancel(); },{capture:true});
  listen(env,"compositionend",() => { composing = false; },{capture:true});
  listen(env,"blur",() => { composing = false; cancel(true); });
  listen(env,"resize",() => { if (menu) drawPanel(); });
  listen(env,"pointerdown",event => {
    if (!menu) { if (job && event.isTrusted) job.abort(); return; }
    keepEvent(event);
    if (event.button !== 0) { if (event.button === 2) rightCanceledAt = env.performance.now(); cancel(); return; }
    if (!event.isTrusted) return;
    const leaf = event.composedPath().find(el => el.dataset?.pieLeaf !== undefined);
    if (leaf) selectLeaf(Number(leaf.dataset.pieLeaf));
  },{capture:true});
  listen(env,"click",event => { if (menu && event.isTrusted) keepEvent(event); },{capture:true});
  listen(env,"contextmenu",event => {
    if (menu || env.performance.now() - rightCanceledAt < 500) {
      rightCanceledAt = -Infinity;
      keepEvent(event);
      cancel();
    }
  },{capture:true});
  listen(env,"wheel",event => {
    if (!menu || menu.category < 0 || !event.deltaY) return;
    keepEvent(event);
    movePage(event.deltaY > 0 ? 1 : -1);
  },{capture:true,passive:false});
  listen(doc,"visibilitychange",() => { if (doc.hidden) { composing = false; cancel(true); } });
  listen(env,"pagehide",destroy);
  env[key] = {
    configure(next) {
      // The worker always renews with a fresh profile. A history-only update must not close an open menu.
      const {history: oldHistory,...before} = config;
      const {history: newHistory,...after} = next;
      if (JSON.stringify(before) !== JSON.stringify(after)) cancel();
      for (const id of learned.keys()) {
        if (!observed.has(id) && next.history?.[id]) learned.delete(id);
      }
      config = next;
      renew();
    },
    poll() {
      renew();
      if (!menu && !job) observeOpenPicker();
      if (!job && doc.hasFocus() && !doc.hidden) remember(currentModel());
      const updates = [...observed].map(([model,thinking]) => ({model,thinking}));
      observed.clear();
      return {observed:updates, actions:actions.splice(0)};
    },
    destroy,
  };
  renew();
  return true;
}
