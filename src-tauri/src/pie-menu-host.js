function installCatstellaPie(config, env = globalThis) {
  const deadZone = 38;
  const pageSize = 6;
  const categories = ["模型", "指令", "提示词", "猫星"];
  const ranks = ["off", "minimal", "low", "medium", "high", "very-high", "max", "auto"];
  const levelLabels = {off:"关闭", minimal:"极低", low:"低", medium:"中", high:"高", "very-high":"极高", max:"最高", auto:"自动"};
  const modelSelector = '[data-testid="model-selector-trigger"]';
  const thinkingSelector = ':is([data-testid="thinking-selector-trigger"],[data-testid="thinking-level-selector-trigger"],[data-testid="thinking-intensity-selector-trigger"])';
  const composerSelector = ':is(.surface-composer,[data-testid="chat-composer"],[data-testid="composer"])';
  const editorSelector = ':is(textarea,input[type="text"],[contenteditable="true"],[data-lexical-editor="true"])';
  const rowSelector = ':is([role="option"],[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"],[data-testid="model-option"],[data-testid="thinking-option"])';
  const groupSelector = '[data-testid="model-selector-effort-group-row"][data-model-base]';
  const key = "__catstellaPieMenu";

  const clip = (v, low, high) => Math.max(low, Math.min(high, v));

  // Keep the origin fixed. Move the entire marking pattern first, then pack
  // it into the usable half of the viewport if it would cover the dead zone.
  function cardLayout(x,y,width,height) {
    const margin = 8;
    const room = [y,width-x,height-y,x];
    let cards, mode = "cross";
    const space = (p,q) => Math.hypot(Math.max(0,Math.abs(x-p)-50), Math.max(0,Math.abs(y-q)-21));
    if (width >= 316 && height >= 218 && (height >= 420 || width >= 620)) {
      const cx = clip(x,158,width-158), cy = clip(y,109,height-109);
      const points = [[cx,cy-80],[cx+100,cy],[cx,cy+80],[cx-100,cy],[cx+100,cy-80]];
      if (points.every(([p,q])=>space(p,q)>deadZone)) {
        cards = points.map(([p,q],i)=>({left:p-(i===4 ? 43 : 50),top:q-21,width:i===4 ? 86 : 100,height:42}));
      }
    }
    if (!cards) {
      const side = Math.max(room[1],room[3]) >= 156 &&
        (height < 360 || Math.max(room[1],room[3]) > Math.max(room[0],room[2]));
      const cols = side ? 1 : width >= 544 ? 5 : 3;
      const rows = Math.ceil(5 / cols);
      const w = Math.min(104,Math.floor((width-2*margin-(cols-1)*6)/cols));
      const h = Math.min(42,Math.floor((height-2*margin-(rows-1)*6)/rows));
      const bw = cols*(w+6)-6, bh = rows*(h+6)-6;
      const left = clip(side ? x + (room[1]>=room[3] ? 48 : -48-bw) : x-bw/2,margin,width-bw-margin);
      const top = clip(side ? y-bh/2 : y+(room[2]>=room[0] ? 48 : -48-bh),margin,height-bh-margin);
      mode = side ? "column" : "ribbon";
      cards = Array.from({length:5},(_,i)=>({
        left:left+(i%cols)*(w+6), top:top+Math.floor(i/cols)*(h+6),width:w,height:h
      }));
    }
    return {mode,cards,x,y,
      left:Math.min(x-deadZone,...cards.map(c=>c.left)),
      right:Math.max(x+deadZone,...cards.map(c=>c.left+c.width)),
      top:Math.min(y-deadZone,...cards.map(c=>c.top)),
      bottom:Math.max(y+deadZone,...cards.map(c=>c.top+c.height))};
  }

  function panelPosition(layout,category,width,height,bw,bh) {
    const card = layout.cards[category];
    const cx = card.left+card.width/2, cy = card.top+card.height/2;
    const w = width-16, h = height-16;
    const regions = [
      [8,8,w,layout.top-18], [layout.right+10,8,width-layout.right-18,h],
      [8,layout.bottom+10,w,height-layout.bottom-18], [8,8,layout.left-18,h]
    ];
    // Prefer the selected side, then either adjacent side. Opposite-side
    // panels are allowed only with the protected pointer path below.
    const options = regions.map(([x,y,rw,rh],i)=>{
      const sw = Math.min(bw,rw), sh = Math.min(bh,rh);
      const turn = Math.min(Math.abs(i-category),4-Math.abs(i-category));
      const fits = sw >= Math.min(210,bw) && sh >= Math.min(135,bh);
      const score = fits ? sw/bw + 1.55*sh/bh - turn*.18 : -10 + Math.min(rw/200,rh/140);
      return {score,width:sw,height:sh,capacity:rh,side:i,
        left:i===3 ? x+rw-sw : i===1 ? x : clip(cx-sw/2,x,x+rw-sw),
        top:i===0 ? y+rh-sh : i===2 ? y : clip(cy-sh/2,y,y+rh-sh)};
    });
    const best = options.sort((a,b)=>b.score-a.score)[0];
    if (best.width >= Math.min(174,bw) && best.height >= Math.min(96,bh)) return best;
    // Keep even the shortest scrollable list out of the cancellation circle.
    const {x,y} = layout;
    const strips = [
      [8,8,w,y-deadZone-12],[x+deadZone+4,8,width-x-deadZone-12,h],
      [8,y+deadZone+4,w,height-y-deadZone-12],[8,8,x-deadZone-12,h]
    ];
    const [sx,sy,rw,rh] = strips.sort((a,b)=>Math.min(260,b[2])*Math.min(180,b[3])-Math.min(260,a[2])*Math.min(180,a[3]))[0];
    const sw = Math.min(rw,bw), sh = Math.min(rh,bh);
    return {left:clip(cx-sw/2,sx,sx+rw-sw),top:clip(cy-sh/2,sy,sy+rh-sh),width:sw,height:sh,capacity:rh,side:-1};
  }

  // Intersection of a ray from the trigger card through the pointer with the
  // entire destination rectangle. A narrow centre line misses diagonal paths.
  function inCorridor(point,anchor,bounds) {
    if (!anchor || !bounds) return false;
    let near = 1, far = Infinity;
    for (const [axis,min,max] of [["x",bounds.left-10,bounds.right+10],["y",bounds.top-10,bounds.bottom+10]]) {
      const d = point[axis]-anchor[axis];
      if (!d) {
        if (anchor[axis]<min || anchor[axis]>max) return false;
        continue;
      }
      const a=(min-anchor[axis])/d, b=(max-anchor[axis])/d;
      near=Math.max(near,Math.min(a,b));
      far=Math.min(far,Math.max(a,b));
    }
    return near<=far;
  }

  const modelKey = (value) => String(value).trim().replace(/\s+/g, " ").toLowerCase();
  function modelInfo(source) {
    const label = String(source || "").replace(/[\u200b-\u200f\u2060\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim()
      .replace(/^.*?(?:current:|当前[：:])\s*/i, "")
      .replace(/[\s.!。:：,，;；–—|·(\[（-]*(?:applies\s+to\s*(?:[\/／]btw\b|(?:all |new )?messages?\b)|takes effect (?:after|on)\b|(?:仅)?适用于\s*(?:[\/／]btw\b|(?:此轮次|本轮|下轮|后续|所有|新))|(?:仅)?对\s*(?:[\/／]btw\b|(?:此轮次|本轮|下轮|后续|新))|(?:将)?在\s*(?:此轮次|本轮|下轮|后续).{0,8}生效).*$/i, "");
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
    if (strategy === "pair" || !ranks.includes(desired)) return null;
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

  if (!config) return {cardLayout, panelPosition, inCorridor, modelInfo, thinkingFor, insertAt, shortcutAllowed};
  const doc = env.document;
  if (!doc?.body) return false;
  if (env[key]) {
    env[key].configure(config);
    return true;
  }
  const life = new env.AbortController();
  let held, pointer, wheel, menu, ring, gear, panel, shadow, toast, lease, toastTimer, job;
  let cards, pendingSwitch;
  let composing = false;
  let rightCanceledAt = -Infinity;
  let modelMemory = new Map();
  let modelTrigger, modelDocument, sampledAt = 0;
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
    return scoped.length === 1 ? scoped[0] : unique(scoped.filter(el => el.closest(composerSelector)?.contains(doc.activeElement)));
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
  const currentModel = (button = selectedButton()) => {
    if (!button) return {model:"", thinking:null};
    const aria = button?.getAttribute("aria-label") || "";
    const info = modelInfo(button.dataset.modelLabel || (/(?:current:|当前[：:])/i.test(aria) ? aria : button?.innerText));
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
      if (visible(controlled) && !controlled.hasAttribute("data-closed")) return controlled;
    }
    const popups = [...doc.querySelectorAll('[role="menu"],[role="listbox"]')].filter(visible);
    const owned = trigger.id && popups.find(pop => pop.getAttribute("aria-labelledby") === trigger.id && !pop.hasAttribute("data-closed"));
    if (owned) return owned;
    if (previous && !trigger.matches(groupSelector)) return unique(popups.filter(pop => !previous.has(pop) && !pop.hasAttribute("data-closed")));
    return null;
  }

  // A CDP target owns one JS realm. No trusted host build is supplied, so
  // never persist capabilities or reuse them across documents or selectors.
  function scopedTrigger() {
    const trigger = selectedButton();
    if (modelTrigger !== trigger || modelDocument !== doc.documentElement || env.performance.now() - sampledAt > 60000) {
      modelMemory.clear();
      modelTrigger = trigger;
      modelDocument = doc.documentElement;
    }
    return trigger;
  }

  function pickerRows(popup) {
    return [...popup.querySelectorAll(rowSelector)]
      .filter(node => node.closest('[role="menu"],[role="listbox"]') === popup &&
        visible(node) && !node.matches(":disabled,[data-disabled]") && !node.closest('[aria-disabled="true"],[inert],[aria-hidden="true"]') && !node.closest("form " + editorSelector));
  }

  function captureChoices(trigger, popup) {
    if (!popup) return [];
    const rows = pickerRows(popup);
    if (trigger.matches(modelSelector)) {
      const available = new Map();
      const options = [];
      const grouped = !!popup.querySelector(groupSelector);
      for (const node of rows) {
        if (grouped && !node.matches(groupSelector)) continue;
        const {model,thinking} = grouped ? {model:node.dataset.modelBase.trim(),thinking:null} : modelInfo(label(node));
        if (!model || !/[\p{Letter}]/u.test(model) || model.length > 96) continue;
        options.push({node,model,thinking,grouped});
        const list = available.get(modelKey(model)) || {model, levels:new Set(), split:false, grouped};
        if (thinking) list.levels.add(thinking);
        available.set(modelKey(model), list);
      }
      modelMemory = available;
      sampledAt = env.performance.now();
      return options;
    }
    const options = rows.map(node => ({node,thinking:buttonThinking(node)})).filter(item => item.thinking);
    const item = modelMemory.get(modelKey(currentModel().model));
    if (item && (!item.levels.size || item.split)) {
      item.levels = new Set(options.map(option => option.thinking));
      item.split = true;
    }
    return options;
  }

  function observeOpenPicker() {
    const model = scopedTrigger();
    if (!model) return;
    for (const trigger of [model, selectedThinking(model)]) {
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
      "[hidden]{display:none!important}.hub,.panel,.toast,.mark{position:fixed}.hub{width:76px;height:76px;overflow:visible;filter:drop-shadow(0 3px 8px #10092444)}",
      ".hub circle{fill:#191820ed;stroke:#8c76bf;stroke-width:1.4}.hub .rim{stroke:#cbb5ff;stroke-width:2;stroke-dasharray:16 36;fill:none}.hub .center{fill:#e5dbfc;font:600 11px Segoe UI,Microsoft YaHei UI,sans-serif;text-anchor:middle;dominant-baseline:central}.hub.ready circle:first-child{fill:#6341a4;stroke:#e3d7ff}",
      ".mark{display:flex;align-items:center;justify-content:center;gap:6px;box-sizing:border-box;pointer-events:auto;color:#f6f3ff;background:#201e2a;border:1px solid #575268;border-radius:13px;box-shadow:0 4px 13px #12082142,inset 0 1px #ffffff0b;font:600 13px Segoe UI,Microsoft YaHei UI,sans-serif;padding:0 5px;white-space:nowrap}",
      ".mark svg{width:18px;height:18px;flex:none;stroke:#cbb6ff;fill:none;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}.mark kbd{font:11px Segoe UI,sans-serif;border-radius:5px;color:#c2b9d6;background:#363341;padding:2px 5px}.mark.on{background:#553b82;border-color:#d1baff}.mark.on kbd{color:#2a1d46;background:#dfceff}.mark.on svg{stroke:white}",
      ".mark.gear{color:#dbccfa;background:#292536}.mark.gear.on{background:#573890}.gear span{font-size:18px}",
      "@media(max-width:310px),(max-height:225px){.mark kbd{display:none}.mark{font-size:12px;gap:3px}}",
      ".panel,.toast{box-sizing:border-box;background:#191820;border:1px solid #4b4761;border-radius:16px;padding:8px;box-shadow:0 8px 22px #100d194d}",
      ".panel{pointer-events:auto;overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;width:min(224px,calc(100vw - 16px));max-height:calc(100vh - 16px)}",
      ".panel b{display:block;padding:3px 7px 5px;color:#d3c2ff}.panel button{display:block;box-sizing:border-box;width:100%;margin:3px 0;border:1px solid transparent;text-align:left;color:inherit;background:#2a2836;border-radius:9px;padding:6px 8px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font:inherit}",
      ".panel button::before{content:attr(data-key);display:inline-block;min-width:18px;text-align:center;margin-right:9px;font:11px/18px Segoe UI,sans-serif;color:#c5bfd6;background:#39364a;border-radius:5px}",
      ".panel button.on{border-color:#bda3f8;background:#493869}.panel button.on::before{background:#ceb9ff;color:#191820}.panel small{display:block;padding:4px 7px 1px;color:#b5afc6}",
      ".panel.groups{width:min(346px,calc(100vw - 16px))}.groups .model{display:flex;align-items:center;gap:3px;min-height:40px}.model .name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}.model .levels{display:flex;gap:2px;font-size:11px;color:#cfbafa}.levels span{border-radius:6px;background:#191820;padding:5px 7px}.levels span.picked{background:#d7c4ff;color:#281d40}.model.on .levels{color:white}.groups .model::before{margin-right:3px}.groups button small{display:inline;margin-left:6px;font-size:10px}",
      ".panel.slim .model{display:grid;grid-template-columns:20px 1fr}.panel.slim .levels{grid-column:2;min-height:24px;align-items:center}.panel.slim .name{max-width:100%}.panel.slim button small{display:block;text-overflow:ellipsis;overflow:hidden}",
      ".mark:hover:not(.on){border-color:#ba9bea;background:#383048}.panel button:hover{border-color:#9478bd}",
      "@media (prefers-reduced-motion:no-preference){:host(:not([data-reduced-motion])) :is(.mark,.panel button,.levels span){transition:background-color 65ms ease-out,border-color 65ms ease-out}:host(:not([data-reduced-motion])) .hub:not([hidden]){animation:appear 70ms ease-out}}",
      "@keyframes appear{from{opacity:.6}to{opacity:1}}",
      ".toast{bottom:16px;right:16px;max-width:calc(100vw - 32px)}",
      ".panel.slim .levels span{padding:4px}.panel.slim .levels{flex-wrap:wrap}.panel b{overflow-wrap:anywhere}",
    ].join("\n");
    ring = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
    ring.setAttribute("class","hub");
    ring.setAttribute("viewBox","0 0 76 76");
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
    gear = doc.createElement("button");
    gear.type = "button";
    gear.className = "mark gear";
    gear.hidden = true;
    gear.tabIndex = -1;
    gear.setAttribute("aria-label","打开猫星设置");
    const icon = doc.createElement("span"), keycap = doc.createElement("kbd");
    icon.textContent = "⚙";
    keycap.textContent = "S";
    gear.append(icon,"设置",keycap);
    buildRing();
    shadow.append(style, ring, ...cards, panel, toast);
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
    cards = categories.map((name,index)=>{
      const button = doc.createElement("button");
      button.type = "button";
      button.tabIndex = -1;
      button.hidden = true;
      button.className = "mark";
      button.dataset.category = String(index);
      const icon = svg("svg",{viewBox:"0 0 24 24","aria-hidden":"true"});
      icon.append(svg("path",{d:glyphs[index]}));
      const number = doc.createElement("kbd");
      number.textContent = String(index+1);
      button.append(icon,name,number);
      return button;
    });
    cards.push(gear);
    ring.replaceChildren(svg("circle",{cx:38,cy:38,r:37}),
      svg("circle",{cx:38,cy:38,r:33,class:"rim",transform:"rotate(-14 38 38)"}),
      svg("text",{x:38,y:39,class:"center"},"松手取消"));
  }

  function placeCards() {
    menu.layout = cardLayout(menu.x,menu.y,env.innerWidth,env.innerHeight);
    ring.style.left = (menu.x-deadZone)+"px";
    ring.style.top = (menu.y-deadZone)+"px";
    // At the viewport edge only the arc can be clipped. Keep the short
    // confirmation cue in the visible part of the circle.
    const cue = ring.lastElementChild;
    menu.shortCue = menu.x < 30 || env.innerWidth-menu.x < 30;
    const pad = menu.shortCue ? 15 : 29;
    cue.setAttribute("x",deadZone+clip(menu.x,pad,env.innerWidth-pad)-menu.x);
    cue.setAttribute("y",deadZone+clip(menu.y,10,env.innerHeight-10)-menu.y);
    cards.forEach((node,i)=>{
      const box = menu.layout.cards[i];
      for (const prop of ["left","top","width","height"]) node.style[prop] = box[prop]+"px";
      node.hidden = false;
    });
  }

  function updateCenter() {
    const ready = !!selectedLeaf();
    gear.classList.toggle("on",!!menu.gear);
    ring.classList.toggle("ready", ready);
    ring.lastElementChild.textContent = (menu.shortCue ? "" : "松手") + (ready ? "确认" : "取消");
  }

  function candidates(category) {
    if (category === 0) {
      const trigger = scopedTrigger();
      const current = modelKey(currentModel(trigger).model);
      const rows = [...modelMemory.values()].flatMap(({model,levels,split,grouped}) => {
        if (grouped) return [{kind:"model",model,trigger,grouped,label:model,current:modelKey(model) === current}];
        const base = {kind:"model",model,trigger};
        const known = levels.size && (!split || modelKey(model) === current);
        if (config.strategy !== "pair") return [{...base,label:model,detail:known ? "" : "档位未知 · 切换后读取"}];
        if (!known) return [{...base,label:model,detail:"仅切换模型 · 档位未知"}];
        return [...levels].map(thinking => ({...base,thinking,split,label:model + " · " + levelLabels[thinking]}));
      });
      return [{kind:"discover",trigger,label:rows.length ? "刷新可用模型" : "读取宿主可用模型",
        detail:rows.length ? "当前窗口 · 宿主版本未知" : "可用档位未知 · 松手读取"}, ...rows];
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
      if (leaf.grouped) {
        button.className = "model";
        const name = doc.createElement("span"), levels = doc.createElement("span");
        name.className = "name";
        name.textContent = (leaf.current ? "● " : "") + leaf.model;
        levels.className = "levels";
        levels.textContent = "思考强度  ›";
        button.replaceChildren(name, levels);
      }
      if (leaf.detail) {
        const detail = doc.createElement("small");
        detail.textContent = leaf.detail;
        button.append(detail);
      }
      button.title = leaf.label;
      button.classList.toggle("on", index === menu.leaf);
      return button;
    });
    const hint = doc.createElement("small");
    hint.textContent = !rows.length ? "暂无预设" : menu.pages > 1 ?
      (menu.page + 1) + "/" + menu.pages + " · 滚轮或 0 翻页" : "移动鼠标或按数字划选";
    const groups = menu.rows.some(row => row.grouped);
    panel.classList.toggle("groups",groups);
    if (groups) hint.textContent = (menu.pages > 1 ? (menu.page+1)+"/"+menu.pages+" · " : "") + "右划或 ← → 选强度 · 松手确认";
    panel.replaceChildren(heading, ...buttons, hint);
    panel.hidden = false;
    panel.classList.remove("slim");
    panel.style.width = (groups ? 346 : 224)+"px";
    panel.style.height = "";
    panel.style.maxHeight = "";
    panel.scrollTop = 0;
    const {width,height} = panel.getBoundingClientRect();
    if (menu.pages > 1) menu.pageHeight = Math.max(menu.pageHeight || 0,height);
    const position = panelPosition(menu.layout,menu.category,env.innerWidth,env.innerHeight,
      width,menu.pageHeight || height);
    panel.style.width = position.width+"px";
    panel.classList.toggle("slim",groups && position.width < 282);
    // A wrapped strength row must reserve its height before the pointer
    // arrives; keep the same extent when the last page has fewer entries.
    const need = Math.max(position.height,panel.getBoundingClientRect().height);
    if (menu.pages > 1) menu.wrappedHeight = Math.max(menu.wrappedHeight || 0,need);
    const actual = Math.min(position.capacity,menu.wrappedHeight || need);
    panel.style.maxHeight = actual+"px";
    if (menu.pages > 1) panel.style.height = actual+"px";
    panel.style.left = position.left+"px";
    const top = clip(position.top-(position.side === 0 ? actual-position.height : 0),8,env.innerHeight-actual-8);
    panel.style.top = top+"px";
    menu.destination = {left:position.left,top,right:position.left+position.width,bottom:top+actual};
  }

  function openCategory(category, point) {
    clearSwitch();
    menu.gear = false;
    if (category !== 0) releaseProbe();
    menu.pageHeight = menu.wrappedHeight = 0;
    menu.choice = null;
    menu.category = category;
    menu.rows = category < 0 ? [] : candidates(category);
    menu.page = 0;
    menu.pages = Math.max(1, Math.ceil(menu.rows.length / pageSize));
    const box = menu.layout.cards[category];
    menu.anchor = point || (box && {x:box.left+box.width/2,y:box.top+box.height/2});
    menu.leaf = -1;
    categories.forEach((_,i)=>cards[i].classList.toggle("on", i === category));
    updateCenter();
    drawPanel();
    if (category === 0 && selectedButton()?.hasAttribute("data-model-label")) void readModels(menu);
  }

  function selectedLeaf() {
    if (menu?.gear) return {kind:"native",action:"settings"};
    if (!menu || menu.leaf < 0) return null;
    const leaf = menu.rows[menu.page * pageSize + menu.leaf];
    if (!leaf?.grouped) return leaf;
    if (menu.choice) return {...leaf,thinking:menu.choice};
    return config.strategy === "pair" ? null : leaf;
  }

  function selectLeaf(index) {
    if (menu.leaf === index) return;
    menu.leaf = index;
    menu.choice = null;
    const row = menu.rows[menu.page * pageSize + index];
    if (index >= 0 && row?.grouped) void showLevels(menu,row,index);
    updateCenter();
    for (const button of panel.querySelectorAll("[data-pie-leaf]")) {
      button.classList.toggle("on", Number(button.dataset.pieLeaf) === index);
      if (Number(button.dataset.pieLeaf) === index && panel.scrollHeight > panel.clientHeight) {
        button.scrollIntoView({block:"nearest",behavior:"instant"});
      }
    }
  }

  function movePage(direction) {
    clearSwitch();
    if (menu.pages < 2) return;
    menu.choice = null;
    menu.page = (menu.page + direction + menu.pages) % menu.pages;
    menu.leaf = -1;
    updateCenter();
    drawPanel();
  }

  function clearSwitch() {
    if (!pendingSwitch) return;
    env.clearTimeout(pendingSwitch.timer);
    pendingSwitch = null;
  }

  function close() {
    releaseProbe();
    menu = null;
    ring?.setAttribute("hidden", "");
    if (panel) panel.hidden = true;
    clearSwitch();
    cards?.forEach(card=>{card.hidden=true;});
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
    const path = event.composedPath();
    if (pendingSwitch) {
      const {node,x,y} = pendingSwitch;
      // Keep the original deadline through small pointer tremors. Continuing
      // across the card cancels the switch until the pointer settles again.
      if (path.includes(node) && Math.hypot(pointer.x-x,pointer.y-y) <= 5) return;
      clearSwitch();
    }
    const leaf = path.find(el => el.dataset?.pieLeaf !== undefined);
    const neutral = Math.hypot(pointer.x-menu.x,pointer.y-menu.y) <= deadZone;
    if (leaf && !neutral) {
      selectLeaf(Number(leaf.dataset.pieLeaf));
      const level = path.find(el => el.dataset?.level);
      selectLevel(leaf,level?.dataset.level);
      return;
    }
    selectLeaf(-1);
    if (menu.gear) {
      if (path.includes(gear)) return;
      menu.gear = false;
      updateCenter();
    }
    if (path.includes(panel)) return;
    const card = cards.find(node=>path.includes(node));
    const next = card && !neutral ? cards.indexOf(card) : -1;
    if (next === menu.category) {
      if (next >= 0) menu.anchor = pointer;
      return;
    }
    const state = menu;
    const enter = () => {
      if (menu !== state) return;
      if (next === 4) armSettings();
      else if (next >= 0 || neutral) openCategory(next,pointer);
    };
    if (menu.category >= 0 && (card || neutral) && inCorridor(pointer,menu.anchor,menu.destination)) {
      // Crossing home cancels the leaf immediately, but needn't close the
      // destination. Another card gets instant visual feedback before commit.
      if (card && !neutral) pendingSwitch = {...pointer,node:card,timer:env.setTimeout(()=>{
        pendingSwitch = null;
        enter();
      },105)};
      return;
    }
    enter();
  }

  function armSettings() {
    openCategory(-1);
    menu.gear = true;
    updateCenter();
  }

  function keyDown(event) {
    if (menu && event.isTrusted && !event.repeat) clearSwitch();
    if (menu && event.isTrusted && event.code === "KeyS" && !event.ctrlKey && !event.metaKey) {
      keepEvent(event);
      if (!event.repeat && !event.isComposing && !composing) armSettings();
      return;
    }
    if ((menu || job) && event.key === "Escape") {
      if (menu) keepEvent(event);
      cancel();
      return;
    }
    if (menu && event.isTrusted && ["ArrowRight","ArrowLeft"].includes(event.key) && menu.leaf >= 0) {
      const row = panel.querySelector(".model.on");
      if (!row) return;
      keepEvent(event);
      const levels = [...row.querySelectorAll("[data-level]")].map(el => el.dataset.level);
      const i = levels.indexOf(menu.choice);
      selectLevel(row,levels[(i < 0 ? (event.key === "ArrowRight" ? 0 : levels.length-1) :
        i + levels.length + (event.key === "ArrowRight" ? 1 : -1)) % levels.length]);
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
    toast.hidden = true;
    placeCards();
    ring.removeAttribute("hidden");
    openCategory(-1);
  }

  function keyUp(event) {
    if (event.key === "Alt" || event.key === "AltGraph") { if (menu) cancel(); return; }
    if (!event.isTrusted || event.code !== held) return;
    held = null;
    keepEvent(event);
    clearSwitch();
    const leaf = selectedLeaf();
    if ((leaf?.grouped || leaf?.kind === "discover") && menu.probe?.popup && shortcutAllowed(event,config.shortcut,composing)) {
      leaf.probe = menu.probe;
      menu.probe = null;
    }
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
        disposeProbe(leaf.probe);
        if (job === controller) job = null;
      }
    });
  }

  const delay = (ms) => new Promise(resolve => env.setTimeout(resolve,ms));
  async function waitFor(check,signal) {
    for (let attempt=0; attempt<14 && !signal.aborted; attempt++) {
      const value = check();
      if (value) return value;
      // First catch synchronous framework commits before the next paint.
      await delay(attempt === 0 ? 0 : attempt === 1 ? 12 : 35);
    }
    return null;
  }

  async function openPicker(trigger,signal) {
    if (!visible(trigger) || trigger.disabled || trigger.getAttribute("aria-disabled") === "true" || signal.aborted) return null;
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

  function disposeProbe(probe) {
    if (!probe) return;
    probe.controller.abort();
    if (probe.opened && probe.trigger.getAttribute("aria-expanded") === "true") probe.trigger.click();
    probe.popup?.removeAttribute("data-catstella-probe");
    probe.style?.remove();
    if (probe.opened && probe.focus?.isConnected && doc.hasFocus() &&
        (doc.activeElement === probe.trigger || probe.popup?.contains(doc.activeElement) || doc.activeElement === doc.body))
      probe.focus.focus({preventScroll:true});
  }

  function releaseProbe() {
    disposeProbe(menu?.probe);
    if (menu) menu.probe = null;
  }

  async function readModels(state) {
    const trigger = scopedTrigger();
    if (!trigger || trigger.disabled || trigger.getAttribute("aria-disabled") === "true") return;
    const probe = state.probe = {trigger,controller:new env.AbortController(),focus:doc.activeElement,
      opened:trigger.getAttribute("aria-expanded") !== "true"};
    if (probe.opened) trigger.click();
    const popup = await waitFor(() => {
      const candidate = popupFor(trigger);
      return candidate?.querySelector(rowSelector) && candidate;
    },probe.controller.signal);
    if (!popup || state !== menu || state.probe !== probe || selectedButton() !== trigger) {
      if (state.probe === probe) releaseProbe();
      return;
    }
    probe.popup = popup;
    if (probe.opened) {
      probe.style = doc.createElement("style");
      probe.style.textContent = "[data-catstella-probe]{opacity:0!important;pointer-events:none!important}";
      popup.setAttribute("data-catstella-probe","");
      doc.head.append(probe.style);
    }
    probe.options = captureChoices(trigger,popup);
    state.rows = candidates(0);
    state.pages = Math.max(1,Math.ceil(state.rows.length/pageSize));
    state.page = 0;
    state.leaf = -1;
    state.choice = null;
    updateCenter();
    drawPanel();
  }

  async function effortOptions(row,signal) {
    if (signal.aborted || !visible(row)) return [];
    if (!popupFor(row)) {
      row.focus({preventScroll:true});
      row.dispatchEvent(new env.KeyboardEvent("keydown",{key:"ArrowRight",code:"ArrowRight",bubbles:true,cancelable:true}));
    }
    const sub = await waitFor(() => popupFor(row),signal);
    if (!sub || signal.aborted || row.getAttribute("aria-expanded") === "false") return [];
    return pickerRows(sub).filter(node => node.matches('[role="menuitemradio"],[role="option"]'))
      .map(node => ({node,thinking:buttonThinking(node)})).filter(option => option.thinking);
  }

  function selectLevel(row,level) {
    if (!row.classList.contains("model") || menu.choice === level) return;
    menu.choice = level;
    for (const chip of row.querySelectorAll("[data-level]")) chip.classList.toggle("picked",chip.dataset.level === level);
    updateCenter();
  }

  async function showLevels(state,leaf,index) {
    const probe = state.probe;
    const rows = probe?.options?.filter(o => o.model === leaf.model) || [];
    const box = panel.querySelector('[data-pie-leaf="' + index + '"] .levels');
    if (!box || rows.length !== 1) return;
    // Keep the previous hint or chips stable while the host updates.
    const options = await effortOptions(rows[0].node,probe.controller.signal);
    if (menu !== state || state.probe !== probe || !box.isConnected || state.leaf !== index) return;
    if (!options.length) { box.textContent = "档位未知"; return; }
    const signature = options.map(o=>o.thinking).join(",");
    if (box.dataset.options === signature && box.childElementCount) return;
    box.dataset.options = signature;
    box.replaceChildren(...options.map(({thinking}) => {
      const chip = doc.createElement("span");
      chip.dataset.level = thinking;
      chip.textContent = levelLabels[thinking];
      return chip;
    }));
  }

  function dismissPicker(trigger, picker) {
    if (picker?.controller) return;
    if (picker?.opened && visible(picker.popup) && visible(trigger) && trigger.getAttribute("aria-expanded") !== "false") {
      trigger.click();
    }
  }

  async function chooseModel(leaf, signal) {
    const trigger = scopedTrigger();
    if (!trigger) return note("未找到唯一的宿主模型选择器");
    if (trigger !== leaf.trigger) return note("模型选择器已变化，请重新读取");
    const previous = currentModel(trigger);
    const composer = trigger.closest(composerSelector);
    const matches = model => {
      const button = selectedButton();
      return button && (composer ? button.closest(composerSelector) === composer : button === trigger)
        && modelKey(currentModel(button).model) === modelKey(model);
    };
    remember(previous);
    const picker = leaf.probe || await openPicker(trigger,signal);
    if (signal.aborted) return;
    if (!picker || trigger !== scopedTrigger() || !visible(picker.popup) || picker.popup.hasAttribute("data-closed")) {
      modelMemory.clear();
      dismissPicker(trigger,picker);
      return note("未能识别宿主模型列表，请重新读取");
    }
    const options = captureChoices(trigger,picker.popup);
    const discover = leaf.kind === "discover";
    const model = discover ? previous.model : leaf.model;
    const item = modelMemory.get(modelKey(model));
    const summary = "已读取 " + modelMemory.size + " 个模型，再次打开轮盘选择";
    const history = Object.fromEntries([...Object.entries(config.history || {}), ...learned]);
    const mapLevel = levels => thinkingFor(config.strategy,leaf.thinking,previous.thinking,model,history,levels);

    if (discover) {
      dismissPicker(trigger,picker);
      if (!modelMemory.size) return note("未找到可用模型，请重新读取");
      // Never select another model just to inspect a separate intensity menu.
      if (!picker.opened || !item || item.grouped || item.levels.size || !matches(model)) return note(summary);
    } else {
      const choices = options.filter(option => modelKey(option.model) === modelKey(model));
      if (leaf.grouped || item?.grouped) {
        if (!leaf.grouped || choices.length !== 1 || !choices[0].grouped) return note("模型不可用，请刷新");
        const options = await effortOptions(choices[0].node,signal);
        const target = leaf.thinking || mapLevel(options.map(o => o.thinking));
        const exact = options.filter(o => o.thinking === target);
        if (signal.aborted) return;
        if (!target || exact.length !== 1 || !visible(exact[0].node) || selectedButton() !== trigger ||
            choices[0].node.dataset.modelBase !== model) return note("档位不可用，请刷新后再选");
        exact[0].node.click();
        const ok = await waitFor(() => matches(model) && currentModel().thinking === target,signal);
        if (signal.aborted) return;
        if (!ok) return note("未确认模型或档位已切换，请检查宿主");
        remember(currentModel());
        return note(model + " · " + levelLabels[target]);
      }
      const combined = item?.levels.size > 0;
      const wanted = combined ? mapLevel([...item.levels]) : null;
      const candidates = choices.filter(option => option.thinking === wanted);
      if (!item || candidates.length !== 1 || (combined && !wanted) ||
          (leaf.thinking && !combined && (!leaf.split || !matches(model)))) {
        dismissPicker(trigger,picker);
        return note("模型或档位不可用，请刷新后再选");
      }
      const chosen = candidates[0];
      if (matches(model) && !combined) dismissPicker(trigger,picker);
      else {
        if (!visible(chosen.node) || signal.aborted) return;
        chosen.node.click();
        const switched = await waitFor(() => matches(model) && (!combined || currentModel().thinking === wanted),signal);
        if (signal.aborted) return;
        if (!switched) return note("未确认模型或档位已切换，请检查宿主");
        if (combined) {
          remember(currentModel());
          return note(model + " · " + levelLabels[wanted]);
        }
      }
    }

    const control = selectedThinking(selectedButton());
    const unknown = discover ? summary + " · 当前档位未知" : model + " · 档位未知，请刷新";
    if (!control || !matches(model)) return note(unknown);
    const levels = await openPicker(control,signal);
    if (signal.aborted) return;
    if (!levels || !matches(model) || selectedThinking(selectedButton()) !== control) {
      dismissPicker(control,levels);
      return note("未确认当前模型的档位，请刷新");
    }
    const levelOptions = captureChoices(control,levels.popup);
    if (discover || (config.strategy === "pair" && !leaf.thinking)) {
      dismissPicker(control,levels);
      return note(!levelOptions.length ? unknown : discover ? summary : model + " · 已读取档位，未调整强度");
    }
    const target = mapLevel(levelOptions.map(option => option.thinking));
    const exact = levelOptions.filter(option => option.thinking === target);
    if (!target || exact.length !== 1 || !visible(exact[0].node)) {
      dismissPicker(control,levels);
      return note(model + " · 档位不可用，请刷新");
    }
    exact[0].node.click();
    const changed = await waitFor(() => matches(model) && currentModel().thinking === target,signal);
    if (signal.aborted) return;
    if (!changed) return note("未确认模型或档位已切换，请检查宿主");
    remember(currentModel());
    note(model + " · " + levelLabels[target]);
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
  listen(env,"resize",() => { if (menu) { clearSwitch(); placeCards(); selectLeaf(-1); drawPanel(); } });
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
    const direction = Math.sign(event.deltaY);
    if (event.composedPath().includes(panel) && panel.scrollHeight > panel.clientHeight &&
        (direction > 0 ? panel.scrollTop + panel.clientHeight < panel.scrollHeight-1 : panel.scrollTop > 0)) {
      selectLeaf(-1);
      panel.scrollTop += direction * Math.max(40,panel.clientHeight*.65);
    } else movePage(direction);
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
      if (!job && !doc.hidden && doc.hasFocus()) {
        if (!menu) observeOpenPicker();
        remember(currentModel());
      }
      const updates = [...observed].map(([model,thinking]) => ({model,thinking}));
      observed.clear();
      return {observed:updates, actions:actions.splice(0)};
    },
    destroy,
  };
  renew();
  return true;
}
