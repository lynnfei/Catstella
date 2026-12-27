// Catstella · Quota & Token Sniffer (支持 Google 原生用量限额双周期同步)
// v1.2.1 变更：
//  1. 接入 KIMINO_API 兼容垫片，杜绝 Firefox 上未捕获的 Promise rejection；
//  2. 新增“输入框上方常驻提示条”实时嗅探 (方案 A)：
//     直接解析 “用量限额将在 6:37 下午 重置  查看用量  升级” 等原生文案，
//     无需用户手动打开用量弹窗即可动态更新重置时间与限流状态；
//  3. MutationObserver 回调全面节流 + 廉价扫描，消除高频 innerText 布局抖动。
(() => {
  if (window.__KIMINO_TRACKER__) return;
  const quotaCycles = [
    ['five', 'currentUsagePercent', 'currentResetTime', 'fiveResetEpoch'],
    ['weekly', 'weeklyUsagePercent', 'weeklyResetTime', 'weeklyResetEpoch']
  ];
  const messageSelectors = [
    'user-query, .user-query, [data-test-id="user-query"]',
    'model-response, [data-test-id="model-response"]',
    'details, .thought-container, [data-test-id="thinking-process"]'
  ];
  const messageSelector = messageSelectors.join(',');

  class KiminoTracker {
    constructor() {
      this.listeners = new Set();
      this.currentChatId = this.extractChatId();
      this.currentScope = this.accountScope();
      this.config = {
        argonMaxSafeTurns: 12,
        argonMaxSafeTokens: 35000
      };

      this.sessionData = {
        chatId: this.currentChatId,
        turns: 0,
        userPromptChars: 0,
        modelOutputChars: 0,
        thinkingChars: 0,
        promptTokensEst: 0,
        outputTokensEst: 0,
        thinkingTokensEst: 0,
        totalTokensEst: 0,
        fatiguePercent: 0,
        status: 'idle',
        rateLimited: false,
        resetTimestamp: null,
        resetCountdownText: '',
        lastActiveTime: Date.now(),
        // 真实 Google 官方用量限额 (5小时当前用量 + 每周限额)
        realQuota: {
          currentUsagePercent: null, // 例如 67%
          currentResetTime: '',      // 例如 "01:37" 或 "6:37 下午"
          weeklyUsagePercent: null,  // 例如 64%
          weeklyResetTime: '',       // 例如 "11月3日23:37"
          fetchedAt: null,
          resetSource: '',           // 'hint-bar' | 'native-dialog'
          isReal: false
        }
      };

      // 嗅探节流与去重状态
      this._lastHintScan = 0;
      this._lastHintSignature = '';
      this._lastDialogScan = 0;
      this._scrapeTimer = null;
      this._lastLedgerAt = 0;   // 用量账本刷新节流
      this._ledgerInFlight = false;
      this._accountGeneration = 0;
      this._isQuotaReader = false; // Fail-closed until elected as the single visible reader for this account scope
      this._lastStreamId = 0;
      this._activeStreamId = null;
      this._lastNetworkCompletionAt = -Infinity;

      this.init();
    }

    async init() {
      const api = window.KIMINO_API;
      try {
        const cfg = await api.storageGet(['argonMaxSafeTurns', 'argonMaxSafeTokens']);
        if (cfg.argonMaxSafeTurns) this.config.argonMaxSafeTurns = cfg.argonMaxSafeTurns;
        if (cfg.argonMaxSafeTokens) this.config.argonMaxSafeTokens = cfg.argonMaxSafeTokens;
      } catch (e) { /* 缓存读取失败不影响实时嗅探 */ }

      this.initNetworkListener();
      this.initDomObserver();
      this.initTurnDomWatcher();
      this.initUrlListener();
      this.startCountdownTimer();
      this.startQuotaRefreshLoop();
      // Cold-start fetch runs only after background elects this visible tab as the account quota reader.
      if (!document.hidden && this._isQuotaReader === true) this.refreshUsageLedger('page-load', true);
      this.startUsagePageScraper();
      // Fallback results go only to the requesting tab, never to shared storage.
      api.raw?.runtime?.onMessage?.addListener(message => {
        if (message?.type !== 'KG_USAGE_RESULT' || message.scope !== this.accountScope()) return;
        const q = message.quota;
        if (!Number.isFinite(q?.fetchedAt) || q.fetchedAt <= (this.sessionData.realQuota.fetchedAt || 0)) return;
        this.mergeQuota(q);
        this.notify();
      });
      // 启动后先立刻嗅探一轮，避免冷启动空白
      setTimeout(() => { this.scheduleScrape(true); }, 800);
    }

    accountScope() {
      const loc = window.location || {};
      return loc.pathname?.match(/^\/u\/(\d{1,4})(?:\/|$)/)?.[1]
        ?? loc.search?.match(/[?&]authuser=(\d{1,4})(?:&|$)/)?.[1] ?? '';
    }

    extractChatId() {
      const match = window.location.pathname.match(/\/app\/([a-zA-Z0-9_-]+)/);
      return match ? match[1] : 'default';
    }

    subscribe(callback) {
      this.listeners.add(callback);
      callback(this.sessionData);
      return () => this.listeners.delete(callback);
    }

    notify() {
      this.calculateMetrics();
      for (const cb of this.listeners) {
        try { cb(this.sessionData); } catch (e) {}
      }
    }

    calculateMetrics() {
      this.sessionData.promptTokensEst = Math.round(this.sessionData.userPromptChars * 0.7);
      this.sessionData.outputTokensEst = Math.round(this.sessionData.modelOutputChars * 0.7);
      this.sessionData.thinkingTokensEst = Math.round(this.sessionData.thinkingChars * 0.7);
      this.sessionData.totalTokensEst = this.sessionData.promptTokensEst + this.sessionData.outputTokensEst + this.sessionData.thinkingTokensEst;

      // Official percentages take precedence; estimates are only a fallback.
      const official = this.sessionData.realQuota.currentUsagePercent;
      const turnRatio = this.sessionData.turns / Math.max(1, this.config.argonMaxSafeTurns);
      const tokenRatio = this.sessionData.totalTokensEst / Math.max(1, this.config.argonMaxSafeTokens);
      const estimate = Math.min(99, Math.round(Math.max(turnRatio, tokenRatio) * 100));

      // 额度算法重构（v1.3.8）：
      // 官方权威优先：只要获取到官方真实配额，100% 以官方真实数据为准！
      // 绝不使用 Math.max(official, estimate) 覆盖，严禁因对话字数增加而虚假上调配额消耗。
      const quota = this.sessionData.realQuota;
      for (const [key, , , epoch] of quotaCycles) {
        quota[`${key}Pending`] = Number.isFinite(quota[epoch]) && quota[epoch] <= Date.now();
      }
      if (quota.fivePending) {
        this.sessionData.fatiguePercent = null;
        quota.displaySource = 'pending';
        if (this.sessionData.status !== 'thinking') this.sessionData.status = 'idle';
        return;
      } else if (typeof official === 'number') {
        this.sessionData.fatiguePercent = official;
        this.sessionData.realQuota.displaySource = 'official';
      } else {
        this.sessionData.fatiguePercent = estimate;
        this.sessionData.realQuota.displaySource = 'estimate';
      }

      if (this.sessionData.rateLimited || this.sessionData.fatiguePercent >= 100) {
        this.sessionData.status = 'rate_limited';
      } else if (this.sessionData.fatiguePercent >= 80) {
        this.sessionData.status = 'exhausted';
      } else if (this.sessionData.fatiguePercent >= 50) {
        this.sessionData.status = 'warning';
      } else if (this.sessionData.status !== 'thinking') {
        this.sessionData.status = 'idle';
      }
    }

    initNetworkListener() {
      window.addEventListener('message', (event) => {
        try {
          if (event.source !== window) return;
          if (event.data?.source !== 'KIMINO_INTERCEPTOR') return;
          const { type, data } = event.data;
          const streamId = data?.streamId;
          if (!Number.isSafeInteger(streamId) || streamId <= 0) return;

          if (type === 'STREAM_START') {
            if (streamId <= this._lastStreamId) return;
            this._lastStreamId = streamId;
            this._activeStreamId = streamId;
            this.sessionData.status = 'thinking';
            if (this.sessionData.activity?.kind !== 'generating') this.sessionData.activity = { kind: 'generating' };
            this.sessionData.lastActiveTime = Date.now();
            this.notify();
          } else if (streamId !== this._activeStreamId) {
            return;
          } else if (type === 'STREAM_COMPLETE') {
            this._activeStreamId = null;
            this._lastNetworkCompletionAt = Date.now();
            this.sessionData.status = 'idle';
            if (this.sessionData.activity?.kind === 'generating') {
              this.sessionData.activity = data.successful === true ? { kind: 'completed' } : null;
            }
            this.sessionData.lastActiveTime = Date.now();
            this.scheduleScrape(true);
            this.notify();
            // Stream completion refreshes the official SSR ledger (throttled).
            this.refreshUsageLedger('after-turn');
          } else if (type === 'RATE_LIMIT_HIT') {
            this.triggerRateLimit('网络返回 429 配额用尽');
          } else if (type === 'STREAM_ERROR') {
            this._activeStreamId = null;
            this.sessionData.status = 'idle';
            this.sessionData.activity = this.sessionData.activity?.kind === 'generating' ? { kind: 'interrupted' } : null;
            this.notify();
          }
        } catch (e) {}
      });
    }

    // 字符串转本地重置对象 { epoch, date, display, isUtcCorrected }
    toLocalResetTime(s, anchorToLedger = true) {
      if (!s) return null;
      const text = String(s).trim();
      const dateMatch = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*([01]?\d|2[0-3])\s*[:：点]\s*(\d{1,2})/);
      if (dateMatch) {
        return this.resolveResetDateTime({
          month: parseInt(dateMatch[1], 10),
          day: parseInt(dateMatch[2], 10),
          hour: parseInt(dateMatch[3], 10),
          minute: parseInt(dateMatch[4], 10)
        });
      }
      const clock = text.match(/(上午|早上|凌晨|中午|下午|傍晚|晚上|今晚|明晚|AM|PM|am|pm)?\s*([01]?\d|2[0-3])\s*[:：]\s*(\d{2})\s*(上午|早上|凌晨|中午|下午|傍晚|晚上|今晚|明晚|AM|PM|am|pm)?/i);
      if (clock) {
        const meridiem = clock[1] || clock[4] || '';
        return this.resolveResetDateTime({
          hour: parseInt(clock[2], 10),
          minute: parseInt(clock[3], 10),
          meridiem, anchorToLedger
        });
      }
      return null;
    }

    // ============ 官方用量账本抓取 (v1.3.9 根治方案) ============
    // 实机破案：/usage 的额度数据【不在任何运行期 RPC】，而是服务端渲染的流式
    // JSON 块 —— HTML 里 <script type="application/json"> 中 id="usage:0" 的
    // chunk 拼接后是 [{data:{viewer:{rpcs:{getUsageInfo:{subscriptionTier,pools:[
    //   {poolType:"GXU_FIVE_HOURLY",percentageUsed,windowRefreshesAt(UTC ISO)},
    //   {poolType:"GXU_WEEKLY",...}]}}}},...}]。
    // 直接 fetch('/usage')（同源带 cookie、no-store）解析即可：零 UI、零导航、
    // 无跨域限制 —— 取代会被同源嵌入策略拦截的 iframe 探针。
    refreshUsageLedger(reason = 'manual', force = false) {
      if (reason === 'widget' && this._ledgerRequest) return this._ledgerRequest;
      const request = this.fetchUsageLedger(reason, force);
      if (this._ledgerInFlight && !this._ledgerRequest) {
        this._ledgerRequest = request;
        const clear = () => { if (this._ledgerRequest === request) this._ledgerRequest = null; };
        request.then(clear, clear);
      }
      return request;
    }

    async fetchUsageLedger(reason, force) {
      const isManual = reason === 'widget';
      // A SPA URL may change before the next route check. Never spend the previous account's lease.
      if (this.currentScope !== this.accountScope()) {
        this.checkRoute();
        if (!isManual) return;
      }
      const generation = this._accountGeneration;
      if (!isManual && (document.hidden || this._isQuotaReader !== true)) {
        if (this._ledgerPendingTimer) {
          clearTimeout(this._ledgerPendingTimer);
          this._ledgerPendingTimer = null;
        }
        return;
      }
      const now = Date.now();
      // Keep one deferred refresh, retaining the original trigger priority.
      const minGap = reason.startsWith('after-turn') ? 3500 : (reason === 'boot' || reason === 'page-load' ? 0 : 30000);
      if (!force && now - (this._lastLedgerAt || 0) < minGap) {
        if (!this._ledgerPendingTimer) {
          const wait = Math.max(3000, minGap - (now - (this._lastLedgerAt || 0)));
          this._ledgerPendingTimer = setTimeout(() => {
            this._ledgerPendingTimer = null;
            if (!document.hidden && this._isQuotaReader === true) {
              this.refreshUsageLedger(reason, false);
            }
          }, wait);
        }
        return;
      }
      if (this._ledgerInFlight) return;
      const path = (typeof window !== 'undefined' && window.location && window.location.pathname) || (typeof location !== 'undefined' && location.pathname) || '';
      const scope = this.accountScope();
      if (/^\/(?:u\/\d+\/)?usage\/?$/.test(path) && reason !== 'after-reset' && reason !== 'widget') return; // 平时直接读取本页 DOM；主动刷新或到点时重新读取服务端
      if (this._ledgerPendingTimer) {
        clearTimeout(this._ledgerPendingTimer);
        this._ledgerPendingTimer = null;
      }
      this._ledgerInFlight = true;
      try {
        let lastErr = null;
        // v1.3.10：瞬时网络失败（VPN 抖动等）必须重试，否则进度条会一直停在旧值
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) await new Promise((r) => setTimeout(r, attempt === 1 ? 800 : 2000));
          // Re-verify visibility, reader lease, and account scope right before every actual fetch attempt.
          if (!isManual && (document.hidden || this._isQuotaReader !== true)) return;
          if (generation !== this._accountGeneration || scope !== this.accountScope()) return;
          try {
            const res = await fetch(scope ? '/usage?authuser=' + scope : '/usage', { credentials: 'include', cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const html = await res.text();
            const info = this.parseUsageLedgerHtml(html);
            if (!info) throw new Error('parse-failed');
            if (generation !== this._accountGeneration || scope !== this.accountScope()) return;
            const confirmed = this.applyUsageLedger(info, reason);
            this._lastLedgerAt = Date.now(); // 成功才计入节流
            this._ledgerFailCount = 0;
            console.log('[Catstella] 用量账本刷新成功 (' + reason + '): 5h ' +
              (this.sessionData.realQuota.currentUsagePercent ?? '?') + '% | 周 ' +
              (this.sessionData.realQuota.weeklyUsagePercent ?? '?') + '%');
            return confirmed;
          } catch (e) {
            lastErr = e;
          }
        }
        // Abort failure accounting / fallback if demoted, hidden, or switched account mid-retry.
        if (generation !== this._accountGeneration || scope !== this.accountScope() || (!isManual && (document.hidden || this._isQuotaReader !== true))) {
          return;
        }
        // 全部失败：30s 后允许重试（不按 60s 节流惩罚）
        this._lastLedgerAt = Date.now() - 30000;
        this._ledgerFailCount = (this._ledgerFailCount || 0) + 1;
        console.warn('[Catstella] 用量账本抓取失败（已重试 3 次）:', lastErr && lastErr.message,
          '| 连败', this._ledgerFailCount, '次');
        // 连续 2 轮失败 → 请求后台开隐藏 /usage 标签页兜底（页面 DOM 抓取链路）
        if (this._ledgerFailCount >= 2) {
          try {
            const rt = (window.KIMINO_API && window.KIMINO_API.raw && window.KIMINO_API.raw.runtime) ||
              (typeof chrome !== 'undefined' ? chrome.runtime : null);
            if (rt && rt.sendMessage) rt.sendMessage({ type: 'KG_USAGE_FALLBACK', scope });
          } catch (e) {}
        }
      } finally {
        if (generation === this._accountGeneration) this._ledgerInFlight = false;
      }
    }

    // HTML → { tier, five, weekly }（five/weekly 为原始 pool 对象）
    parseUsageLedgerHtml(html) {
      const chunks = [];
      const re = /<script[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
      let m;
      while ((m = re.exec(html)) !== null) {
        const body = m[1];
        if (!body || body.indexOf('usage:0') === -1) continue;
        try {
          const obj = JSON.parse(body);
          (obj.events || []).forEach((ev) => {
            if (ev && ev.id === 'usage:0' && ev.kind === 'chunk' && typeof ev.chunk === 'string') {
              chunks.push(ev.chunk);
            }
          });
        } catch (e) {}
      }
      if (!chunks.length) return null;
      let data;
      try { data = JSON.parse(chunks.join('')); } catch (e) { return null; }
      const info = this.findUsageInfo(data);
      if (!info || !Array.isArray(info.pools)) return null;
      const five = info.pools.find((p) => p && p.poolType === 'GXU_FIVE_HOURLY');
      const weekly = info.pools.find((p) => p && p.poolType === 'GXU_WEEKLY');
      if (!five && !weekly) return null;
      return { tier: info.subscriptionTier || '', five, weekly };
    }

    findUsageInfo(node) {
      if (!node || typeof node !== 'object') return null;
      if (Array.isArray(node)) {
        for (const item of node) {
          const r = this.findUsageInfo(item);
          if (r) return r;
        }
        return null;
      }
      if (Array.isArray(node.pools) && node.pools.some((p) => p && p.poolType)) return node;
      for (const key of Object.keys(node)) {
        const r = this.findUsageInfo(node[key]);
        if (r) return r;
      }
      return null;
    }

    // UTC ISO → 本地毫秒（V8/Gecko 对超长小数秒解析不一致，先截断到毫秒）
    isoToMs(iso) {
      try {
        if (!iso) return null;
        const normalized = String(iso).replace(/\.(\d{3})\d+/, '.$1');
        const ms = Date.parse(normalized);
        return Number.isFinite(ms) ? ms : null;
      } catch (e) { return null; }
    }

    // 本地时钟文案（与 Google 一致：24h HH:MM）
    formatClockLocal(ms) {
      try {
        const d = new Date(ms);
        return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      } catch (e) { return ''; }
    }

    formatWeekLocal(ms) {
      try {
        const d = new Date(ms);
        if (globalThis.CatstellaI18n?.getLocale() === 'en-US') {
        return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      }
      return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' +
          String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
      } catch (e) { return ''; }
    }

    applyUsageLedger(info, reason) {
      const resetEpoch = pool => this.isoToMs(pool?.gxu?.windowRefreshesAt) ?? this.isoToMs(pool?.windowRefreshesAt);
      const fiveMs = resetEpoch(info.five);
      const weekMs = resetEpoch(info.weekly);
      const fivePct = info.five && typeof info.five.percentageUsed === 'number'
        ? Math.min(100, Math.round(info.five.percentageUsed * 100)) : null;
      const weekPct = info.weekly && typeof info.weekly.percentageUsed === 'number'
        ? Math.min(100, Math.round(info.weekly.percentageUsed * 100)) : null;

      const confirmed = this.updateRealQuota({
        currentUsagePercent: fivePct,
        currentResetTime: fiveMs ? this.formatClockLocal(fiveMs) : '',
        weeklyUsagePercent: weekPct,
        weeklyResetTime: weekMs ? this.formatWeekLocal(weekMs) : '',
        fiveResetEpoch: fiveMs,
        weeklyResetEpoch: weekMs,
        resetSource: 'usage-ledger',
        subscriptionTier: info.tier || '',
        isReal: true
      });
      console.log('[Catstella] 用量账本已刷新 (' + reason + '): 5h ' +
        (fivePct !== null ? fivePct + '%' : '?') + ' @ ' + (fiveMs ? this.formatClockLocal(fiveMs) : '?') +
        ' | 周 ' + (weekPct !== null ? weekPct + '%' : '?') + ' @ ' + (weekMs ? this.formatWeekLocal(weekMs) : '?'));
      try { this.scrapePromptResetHint(); } catch (e) {}
      return confirmed;
    }

    // 统一解析 Google 用量文本（弹窗、/usage 页面、隐形探针均复用此逻辑）
    parseQuotaText(text) {
      if (!text || typeof text !== 'string') return null;
      let currentPct = null;
      let currentReset = '';
      let weeklyPct = null;
      let weeklyReset = '';

      // 1. 当前用量百分比（中英文兼容：已使用 67% / 67% 已使用 / 67% used）
      const curMatch = text.match(/当前(?:用量|周期)?[\s\S]*?已使用\s*(\d+)%/i) ||
                       text.match(/当前(?:用量|周期)?[\s\S]*?(\d+)%\s*(?:已使用|used)/i) ||
                       text.match(/current\s*usage[\s\S]*?(\d+)%\s*used/i) ||
                       text.match(/已使用\s*(\d+)%[\s\S]*?重置时间/i);
      if (curMatch) currentPct = parseInt(curMatch[1], 10);

      // 2. 当前周期重置时间
      const curResetMatch = text.match(/当前(?:用量|周期)?[\s\S]*?重置时间[:：\s]*([0-9:apmAPM\s\u4e00-\u9fa5]+?)(?:的|\n|\r|<|$)/i) ||
                            text.match(/(?:重置时间|resets?[:：\s]*)\s*((?:[01]?\d|2[0-3])\s*[:：]\s*\d{2}(?:\s*(?:上午|下午|AM|PM))?)/i) ||
                            text.match(/((?:[01]?\d|2[0-3])\s*[:：]\s*\d{2}(?:\s*(?:上午|下午|AM|PM))?)\s*重置/i);
      if (curResetMatch) currentReset = (curResetMatch[1] || '').replace('重置', '').trim();

      // 3. 每周限额百分比
      const weekMatch = text.match(/每周限额[\s\S]*?已使用\s*(\d+)%/i) ||
                        text.match(/每周限额[\s\S]*?(\d+)%\s*(?:已使用|used)/i) ||
                        text.match(/weekly\s*(?:limit|usage)[\s\S]*?(\d+)%\s*used/i);
      if (weekMatch) weeklyPct = parseInt(weekMatch[1], 10);

      // 4. 每周重置时间
      const weekResetMatch = text.match(/每周限额[\s\S]*?重置时间[:：\s]*([^\n\r<]+)/i) ||
                             text.match(/(?:weekly[\s\S]*?resets?[:：\s]*|重置时间[:：\s]*)((\d{1,2}\s*月\s*\d{1,2}\s*日|[A-Za-z]{3}\s*\d{1,2})[\s\S]*?(?:[01]?\d|2[0-3])\s*[:：]\s*\d{2})/i) ||
                             text.match(/(\d{1,2}\s*月\s*\d{1,2}\s*日\s*(?:[01]?\d|2[0-3])\s*[:：]\s*\d{2})/i);
      if (weekResetMatch) weeklyReset = (weekResetMatch[1] || '').trim();

      if (currentPct === null && weeklyPct === null && !currentReset && !weeklyReset) return null;
      return { currentPct, currentReset, weeklyPct, weeklyReset };
    }

    setQuotaReader(allowed) {
      const next = allowed === true;
      const promoted = next && this._isQuotaReader !== true;
      this._isQuotaReader = next;
      if (!next && this._ledgerPendingTimer) {
        clearTimeout(this._ledgerPendingTimer);
        this._ledgerPendingTimer = null;
      }
      if (promoted && !document.hidden) {
        const q = this.sessionData.realQuota;
        const neverFetched = !Number.isFinite(q.fetchedAt);
        const stale = neverFetched || Date.now() - q.fetchedAt >= 5 * 60 * 1000;
        if (stale || q.fivePending || q.weeklyPending) {
          this.refreshUsageLedger('reader-handoff', neverFetched);
        }
      }
    }

    startQuotaRefreshLoop() {
      // Single periodic visible reader per account scope; hidden tabs never poll /usage.
      setInterval(() => {
        if (!document.hidden && this._isQuotaReader === true) this.refreshUsageLedger('periodic');
      }, 5 * 60 * 1000);
    }

    // ============ /usage 路由自身的 DOM 抓取 ============
    // 双重用途：
    //  a) 用户手动打开用量页时，本页 tracker 直接读 DOM 同步准确数据；
    //  b) background 的隐藏兜底标签页（KG_USAGE_FALLBACK）打开 /usage 后，
    //     由本抓取器读数并通知后台关闭 —— Edge/老环境账本 fetch 失败时的保底链路。
    startUsagePageScraper() {
      const path = (typeof window !== 'undefined' && window.location && window.location.pathname) || (typeof location !== 'undefined' && location.pathname) || '';
      if (!/^\/(?:u\/\d+\/)?usage\/?$/.test(path)) return;
      let attempts = 0;
      const timer = setInterval(() => {
        attempts++;
        try {
          const ul = document.querySelector('ul[aria-label="用量周期"], [aria-label*="用量周期"]');
          const text = ul ? (ul.innerText || ul.textContent || '') : (document.body.innerText || '');
          const parsed = this.parseQuotaText(text);
          if (parsed && (parsed.currentPct !== null || parsed.weeklyPct !== null)) {
            let curReset = parsed.currentReset || this.sessionData.realQuota.currentResetTime;
            let weekReset = parsed.weeklyReset || this.sessionData.realQuota.weeklyResetTime;
            const five = this.parseDomCycleReset(parsed.currentReset);
            if (five) curReset = five.display;
            if (parsed.weeklyReset) {
              const locW = this.toLocalResetTime(parsed.weeklyReset);
              if (locW) weekReset = locW.display;
            }
            this.updateRealQuota({
              currentUsagePercent: parsed.currentPct,
              currentResetTime: curReset,
              currentResetRaw: parsed.currentReset,
              weeklyUsagePercent: parsed.weeklyPct,
              weeklyResetTime: weekReset,
              fiveResetEpoch: five?.epoch,
              weeklyResetEpoch: this.toLocalResetTime(parsed.weeklyReset)?.epoch,
              resetSource: 'usage-page-dom',
              isReal: true
            });
            // 通知后台：兜底页已完成使命，可关闭
            try {
              const rt = (window.KIMINO_API && window.KIMINO_API.raw && window.KIMINO_API.raw.runtime) ||
                (typeof chrome !== 'undefined' ? chrome.runtime : null);
              if (rt && rt.sendMessage) rt.sendMessage({ type: 'KG_USAGE_FALLBACK_DONE', scope: this.accountScope(), quota: this.sessionData.realQuota });
            } catch (e) {}
            clearInterval(timer);
            console.log('[Catstella] 已从用量页 DOM 同步官方配额（兜底链路）');
          } else if (attempts >= 25) {
            clearInterval(timer);
          }
        } catch (e) { clearInterval(timer); }
      }, 1000);
    }

    initDomObserver() {
      const observer = new MutationObserver(records => {
        if (document.hidden) return;
        if (this._metrics && !this.markChangedMessages(records)) return;
        this.scheduleScrape();
      });
      this._messageObserver = observer;
      const startObserve = () => {
        if (document.hidden || !document.body) return;
        observer.observe(document.body, {
          childList: true, subtree: true, characterData: true,
          attributes: true, attributeFilter: ['class', 'data-test-id']
        });
        this.scheduleScrape(true);
      };
      if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', startObserve, { once: true });
      } else startObserve();

      document.addEventListener('visibilitychange', () => {
        observer.disconnect();
        this._metrics = null;
        if (this._scrapeTimer) clearTimeout(this._scrapeTimer);
        this._scrapeTimer = null;
        if (document.hidden) {
          this.__turnPending = false;
          return;
        }
        this.checkRoute();
        startObserve();
        if (!this._ledgerInFlight && Date.now() - this._lastLedgerAt >= 30000) this.refreshUsageLedger('visible');
      });

      // 30s 安全轮询：兜住无结构性变更时的提示条文案变化 (倒计时跳变等)
      setInterval(() => this.scheduleScrape(true), 30000);
    }

    // ============ DOM 级回合完成检测（interceptor STREAM 事件的兜底） ============
    // 用户诉求：每次对方 AI 输出完毕自动刷新额度。STREAM 事件依赖 MAIN world
    // 拦截器（Edge/老 Firefox 上可能失灵），此处用纯 DOM 启发式兜底：
    // user-query 数量增加 = 新回合开始；最后一条回复文本 2s 不再变化 = 输出完毕
    // → 刷账本（内部 20s 节流 + 延后补刷，不会打爆网络）。
    initTurnDomWatcher() {
      this.__turnLastUq = -1;
      this.__turnLastText = '';
      this.__turnPending = false;
      this.__turnSettleAt = 0;

      setInterval(() => {
        try {
          if (document.hidden) return;
          if (this._messageObserver) {
            if (!this._metrics) return;
            if (this._metrics.dirty.size) this.scanDomMetrics();
          }
          const index = this._metrics;
          const uqs = index ? index.groups[0].sizes.size : document.querySelectorAll('user-query').length;
          const text = index ? index.replyText : [...document.querySelectorAll('model-response')].pop()?.textContent || '';
          if (uqs > this.__turnLastUq) {
            this.__turnPending = true;
            this.__turnLastUq = uqs;
            this.__turnSettleAt = Date.now();
          }
          if (text !== this.__turnLastText) {
            this.__turnLastText = text;
            this.__turnPending = true;
            this.__turnSettleAt = Date.now();
          }
          if (this.__turnPending && this.__turnSettleAt && Date.now() - this.__turnSettleAt > 1200) {
            this.__turnPending = false;
            if (Date.now() - this._lastNetworkCompletionAt >= 3500) this.refreshUsageLedger('after-turn-dom');
          }
        } catch (e) {}
      }, 600);
    }

    // 防抖调度：高频 DOM 突变时 600ms 合并一次，强制模式立即执行
    scheduleScrape(force = false) {
      if (document.hidden) return;
      if (force) {
        if (this._scrapeTimer) { clearTimeout(this._scrapeTimer); this._scrapeTimer = null; }
        this.runScrapes();
        return;
      }
      if (this._scrapeTimer) return;
      this._scrapeTimer = setTimeout(() => {
        this._scrapeTimer = null;
        this.runScrapes();
      }, 600);
    }

    runScrapes() {
      if (document.hidden) return;
      try { this.scanDomMetrics(); this.detectRateLimitFromDom(); } catch (e) {}
      try { this.sniffResetHintBar(); } catch (e) {}
      try { this.scrapeRealQuotaFromDom(); } catch (e) {}
    }

    // ============ 核心：输入框上方常驻提示条嗅探 (方案 A) ============
    // 示例文案: “用量限额将在 6:37 下午 重置  查看用量  升级”
    //          “你已达到用量上限，将在 7:00 下午 重置”
    //          “Usage limit resets at 6:37 PM · See usage · Upgrade”
    sniffResetHintBar() {
      const now = Date.now();
      if (now - this._lastHintScan < 2000) return; // 2s 节流
      this._lastHintScan = now;

      const candidates = new Set();
      const fastSelectors = [
        '.gem-banner-container',
        '[data-test-id="gem-banner-description-input"]',
        '.inline-upgrade-banner-row',
        '.ai-credits-input-plate-indicator',
        '.ai-credits-input-plate-indicator-title',
        '.inline-upgrade-banner-text',
        '[role="status"]', '[role="alert"]', 'mat-snack-bar-container',
        '.input-area-container', '.bottom-container', '.input-area'
      ];
      try {
        document.querySelectorAll(fastSelectors.join(',')).forEach((el) => candidates.add(el));
      } catch (e) {}

      for (const el of candidates) {
        if (!el || !el.isConnected) continue;
        const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!text || text.length > 300) continue;
        const parsed = this.parseResetHint(text);
        if (!parsed) continue;

        // 智能时区页面同步：优先使用账本权威时间，若持有账本或判定为 Google UTC 时间，在页面上同步修正文案
        const ledgerTime = (this.sessionData.realQuota && this.sessionData.realQuota.currentResetTime) || '';
        if ((ledgerTime || parsed.isUtcCorrected) && parsed.rawDisplay && el) {
          this.patchElementTimezoneText(el, parsed);
        }

        const signature = `${parsed.display}|${parsed.limited ? 1 : 0}|${parsed.resetAt ? parsed.resetAt.getTime() : ''}`;
        if (signature === this._lastHintSignature) continue; // 文案未变不重复广播
        this._lastHintSignature = signature;

        // 1) 更新官方重置时间展示 (当前周期)
        // v1.3.10: 账本数据新鲜时，提示条时间【不得覆盖】——实测 Google 提示条
        // 与账本/用量页存在 1 小时级错位（21:37 vs 22:37），账本才是权威值；
        // 提示条只在账本缺失/过期（>10 分钟）时作为兜底时间源。
        const ledgerFresh = this.sessionData.realQuota.resetSource === 'usage-ledger' &&
          this.sessionData.realQuota.fetchedAt &&
          (now - this.sessionData.realQuota.fetchedAt < 10 * 60 * 1000);
        if (parsed.resetAt && !ledgerFresh && !Number.isFinite(this.sessionData.realQuota.fiveResetEpoch)) {
          this.sessionData.realQuota.currentResetTime = parsed.display;
          this.sessionData.realQuota.fetchedAt = now;
          this.sessionData.realQuota.isReal = true;
          this.sessionData.realQuota.resetSource = 'hint-bar';
          this.sessionData.realQuota.fiveResetEpoch = parsed.resetAt.getTime();
          this.sessionData.resetTimestamp = parsed.resetAt.getTime();
        }

        // 2) 提示条宣告已限流 → 进入限流态
        if (parsed.limited) {
          this.sessionData.rateLimited = true;
          this.sessionData.status = 'rate_limited';
          if (parsed.resetAt && !ledgerFresh) this.sessionData.resetTimestamp = parsed.resetAt.getTime();
          // 若每周限额尚未同步，立即刷新账本同步每周配额
          if (!this.sessionData.realQuota.weeklyResetTime || this.sessionData.realQuota.weeklyUsagePercent === null) {
            this.refreshUsageLedger('hint-limited');
          }
        } else if (this.sessionData.rateLimited && parsed.resetAt && parsed.resetAt.getTime() > now && !ledgerFresh) {
          // 限流解除但倒计时仍在走：保持限流态直到时间耗尽（仅限账本过期时）
          this.sessionData.resetTimestamp = parsed.resetAt.getTime();
        }

        console.log('[Catstella] 从常驻提示条捕获官方重置信息:', parsed.display, parsed.limited ? '(限流中)' : '');
        this.notify();
      }
    }

    // 在页面 DOM 节点上将 Google 原生/异区时间文本替换为本地系统时间文案
    patchElementTimezoneText(containerEl, parsed) {
      try {
        if (!containerEl || !parsed.rawDisplay) return;

        // 账本为第一绝对权威源：直接使用账本的本地重置时间（例如 02:37）
        const ledgerTime = (this.sessionData.realQuota && this.sessionData.realQuota.currentResetTime) || '';
        const effectiveDisplay = ledgerTime || parsed.display;
        if (!effectiveDisplay) return;

        if (containerEl.getAttribute('data-kimino-tz-fixed') === effectiveDisplay) return;

        const replacement = `${effectiveDisplay}（本地时间）`;
        const targetText = parsed.rawDisplay;

        // 兼容已有的旧替换文案（例如之前误算生成的 "03:37（本地时间）" 或带不同时间的本地标记）
        const tzBadgeRegex = /(?:[01]?\d|2[0-3])\s*[:：]\s*\d{2}(?:\s*(?:上午|下午|AM|PM))?（本地时间）/;

        const walker = document.createTreeWalker(
          containerEl,
          NodeFilter.SHOW_TEXT,
          {
            acceptNode(node) {
              if (!node.nodeValue) return NodeFilter.FILTER_REJECT;
              if (tzBadgeRegex.test(node.nodeValue)) return NodeFilter.FILTER_ACCEPT;
              return node.nodeValue.includes(targetText) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
          }
        );

        let textNode = walker.nextNode();
        let patched = false;
        while (textNode) {
          if (tzBadgeRegex.test(textNode.nodeValue)) {
            textNode.nodeValue = textNode.nodeValue.replace(tzBadgeRegex, replacement);
            patched = true;
          } else if (textNode.nodeValue.includes(targetText)) {
            textNode.nodeValue = textNode.nodeValue.replace(targetText, replacement);
            patched = true;
          }
          textNode = walker.nextNode();
        }

        if (patched) {
          containerEl.setAttribute('data-kimino-tz-fixed', effectiveDisplay);
          console.log(`[Catstella] 页面提示条时区自动修正成功: "${targetText}" → "${replacement}"`);
        }
      } catch (e) {}
    }

    // 解析提示条文案 → { resetAt: Date|null, display: string, rawDisplay: string, isUtcCorrected: boolean, limited: boolean }
    parseResetHint(rawText) {
      const text = (rawText || '').replace(/\s+/g, ' ').trim();
      if (!text) return null;

      // 门禁：必须是“额度提示条”语境，避免把聊天内容里的普通“重置”误判
      const isQuotaContext = /用量限额|用量上限|额度|查看用量|usage\s*limit|resets?\s*(at|in)|see\s*usage|upgrade|升级/i.test(text);
      if (!isQuotaContext) return null;

      const limited = /已达到(用量|限额)?上限|用量已(达|到)上限|已达限额|达到限额|usage\s*limit\s*(has\s*been\s*)?(hit|reached)|you'?ve\s*(hit|reached)|you\s*(hit|reached)/i.test(text);
      const hasResetWord = /重置|resets?/i.test(text);
      if (!limited && !hasResetWord) return null;

      // ---- 相对时间: “2小时30分钟后” / “in 2h 30m” ----
      const relCn = text.match(/(\d+)\s*小时(?:\s*(\d+)\s*分(?:钟)?)?\s*(?:之?后|后)/);
      const relEn = text.match(/in\s+(\d+)\s*(?:hours?|hrs?)(?:\s+(\d+)\s*(?:minutes?|mins?))?/i);
      if (relCn || relEn) {
        const m = relCn || relEn;
        const hours = parseInt(m[1], 10) || 0;
        const mins = m[2] ? parseInt(m[2], 10) : 0;
        return {
          resetAt: new Date(Date.now() + (hours * 60 + mins) * 60000),
          display: m[0].trim(),
          rawDisplay: m[0].trim(),
          isUtcCorrected: false,
          limited
        };
      }

      // ---- 绝对日期: “11月3日 23:37” / “11月3日09:37” ----
      const dateMatch = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日\s*([01]?\d|2[0-3])\s*[:：点]\s*(\d{1,2})/);
      if (dateMatch) {
        const resolved = this.resolveResetDateTime({
          month: parseInt(dateMatch[1], 10),
          day: parseInt(dateMatch[2], 10),
          hour: parseInt(dateMatch[3], 10),
          minute: parseInt(dateMatch[4], 10)
        });
        if (resolved) {
          return {
            resetAt: resolved.date,
            display: resolved.display,
            display12h: resolved.display12h,
            rawDisplay: dateMatch[0].trim(),
            isUtcCorrected: resolved.isUtcCorrected,
            limited
          };
        }
      }

      // ---- 绝对时刻: “下午 6:37” / “6:37 下午” / “18:37” / “6:37 PM” / “9:37 上午” ----
      let hour = null;
      let minute = null;
      let meridiem = '';
      let rawDisplay = '';

      const timeBefore = text.match(/(上午|早上|凌晨|中午|下午|傍晚|晚上|今晚|明晚|AM|PM|am|pm)\s*([01]?\d|2[0-3])\s*[:：]\s*(\d{2})/);
      const timeAfter = text.match(/([01]?\d|2[0-3])\s*[:：]\s*(\d{2})\s*(上午|早上|凌晨|中午|下午|傍晚|晚上|今晚|明晚|AM|PM|am|pm)?/);

      if (timeBefore) {
        meridiem = timeBefore[1];
        hour = parseInt(timeBefore[2], 10);
        minute = parseInt(timeBefore[3], 10);
        rawDisplay = timeBefore[0].trim();
      } else if (timeAfter) {
        hour = parseInt(timeAfter[1], 10);
        minute = parseInt(timeAfter[2], 10);
        meridiem = timeAfter[3] || '';
        rawDisplay = timeAfter[0].trim();
      }

      if (hour === null) return null;

      const isTomorrow = /明天|明晚|tomorrow/i.test(text);
      const resolved = this.resolveResetDateTime({
        hour,
        minute,
        meridiem,
        tomorrow: isTomorrow
      });
      if (!resolved) return null;

      return {
        resetAt: resolved.date,
        display: resolved.display,
        display12h: resolved.display12h,
        rawDisplay,
        isUtcCorrected: resolved.isUtcCorrected,
        limited
      };
    }

    // ============ 时区智能推断与换算引擎 (UTC vs Local 自适应) ============
    // Google Gemini 官方后端在渲染配额重置文本时，普遍直接吐出服务器 UTC 时间
    // （例如当前本地时间 16:35，页面显示 "11月3日09:37 重置" 或 "9:37 上午 重置"）。
    // 若盲目当成本地时间解析，会导致：
    //  1) 误以为 09:37 已过去 7 小时，被迫顺延至明天/明年；
    //  2) 倒计时由真实的 1h02m 错乱变成 17h02m！
    // 本引擎同时推算 UTC 与本地时区时间戳，按窗口合理度自适应决断，并换算为本地系统时间。
    resolveResetDateTime({ month, day, hour, minute, meridiem = '', tomorrow = false, anchorToLedger = true }) {
      try {
        let h = hour;
        const m = minute || 0;
        const am = /上午|早上|凌晨|AM/i.test(meridiem);
        const pm = /下午|傍晚|晚上|今晚|明晚|PM/i.test(meridiem);
        if (pm && h < 12) h += 12;
        if (am && h === 12) h = 0;

        const now = new Date();
        const nowMs = now.getTime();
        const tzOffsetMin = now.getTimezoneOffset(); // 本地距 UTC 分钟数（例如东八区为 -480）

        // 门禁：若账本已持有权威 5h 重置时间戳且未携带跨月日期，优先与账本绝对对齐
        if (anchorToLedger && !month && !day && this.sessionData.realQuota && this.sessionData.realQuota.fiveResetEpoch) {
          const epoch = this.sessionData.realQuota.fiveResetEpoch;
          if (epoch > nowMs - 90 * 60000 && epoch < nowMs + 6 * 3600 * 1000) {
            const date = new Date(epoch);
            const display = this.sessionData.realQuota.currentResetTime || this.formatClockLocal(epoch);
            const h24 = date.getHours();
            const mStr = String(date.getMinutes()).padStart(2, '0');
            const p = h24 >= 12 ? '下午' : '上午';
            const h12 = h24 % 12 || 12;
            const display12h = `${p} ${h12}:${mStr}`;
            return {
              date,
              epoch,
              display,
              display12h,
              isUtcCorrected: true
            };
          }
        }

        // 1. 假设字符串表示的是 UTC 时间
        const utcYear = now.getUTCFullYear();
        const utcMonth = month ? month - 1 : now.getUTCMonth();
        const utcDay = day || now.getUTCDate();
        let targetUtcMs = Date.UTC(utcYear, utcMonth, utcDay, h, m, 0, 0);

        if (tomorrow) {
          targetUtcMs += 24 * 3600 * 1000;
        } else if (!month) {
          // 纯时刻：若在 UTC 下过去超过 90 分钟，说明是下一个周期的时刻（例如明天同一时刻）
          // 但若仅过去数分钟（<= 90 分钟），说明是刚刚到达/正在重置的当前周期，绝不跨天顺延！
          if (targetUtcMs <= nowMs - 90 * 60000) {
            targetUtcMs += 24 * 3600 * 1000;
          }
        } else if (month && day) {
          // 明确带有月日：若在 UTC 下过去超过 30 天，才考虑跨年
          if (targetUtcMs <= nowMs - 30 * 24 * 3600 * 1000) {
            const nextUtc = new Date(targetUtcMs);
            nextUtc.setUTCFullYear(nextUtc.getUTCFullYear() + 1);
            targetUtcMs = nextUtc.getTime();
          }
        }
        const diffUtc = targetUtcMs - nowMs;

        // 2. 假设字符串表示的是 本地时间
        let targetLocal = new Date(now.getFullYear(), month ? month - 1 : now.getMonth(), day || now.getDate(), h, m, 0, 0);
        if (tomorrow) {
          targetLocal.setDate(targetLocal.getDate() + 1);
        } else if (!month) {
          if (targetLocal.getTime() <= nowMs - 90 * 60000) {
            targetLocal.setDate(targetLocal.getDate() + 1);
          }
        } else if (month && day) {
          if (targetLocal.getTime() <= nowMs - 30 * 24 * 3600 * 1000) {
            targetLocal.setFullYear(targetLocal.getFullYear() + 1);
          }
        }
        const diffLocal = targetLocal.getTime() - nowMs;

        // 3. 自适应仲裁：UTC 还是 本地时区？
        // Gemini 配额周期通常为 5 小时滚动窗口，每周限额为 1~7 天。
        let isUtc = false;
        if (tzOffsetMin === 0) {
          isUtc = false;
        } else {
          // 仲裁核心：Gemini 滚动窗口为 5 小时，重置点必然在当前时刻附近 [-90m, +6.5h]
          const utcInWindow = diffUtc >= -90 * 60000 && diffUtc <= 6.5 * 3600 * 1000;
          const localInWindow = diffLocal >= -90 * 60000 && diffLocal <= 6.5 * 3600 * 1000;

          if (utcInWindow && !localInWindow) {
            isUtc = true;
          } else if (utcInWindow && localInWindow) {
            // 两者看似都在窗口内：取距离当前时间绝对值更接近的那个
            if (Math.abs(diffUtc) < Math.abs(diffLocal)) {
              isUtc = true;
            }
          } else if (!utcInWindow && !localInWindow) {
            // 都不在 5 小时小窗口内（如每周限额 1~7 天）：比较绝对距离
            if (Math.abs(diffUtc) < Math.abs(diffLocal)) {
              isUtc = true;
            }
          }
        }

        const finalEpoch = isUtc ? targetUtcMs : targetLocal.getTime();
        const finalDate = new Date(finalEpoch);

        // 格式化为当前系统本地时间的展示字符串
        const localH24 = finalDate.getHours();
        const localM = String(finalDate.getMinutes()).padStart(2, '0');
        const localMonth = finalDate.getMonth() + 1;
        const localDay = finalDate.getDate();

        // 12小时制表达 (例如 "下午 5:37")
        const isPm = localH24 >= 12;
        const h12 = localH24 % 12 || 12;
        const meridiemText = isPm ? '下午' : '上午';
        const display12h = `${meridiemText} ${h12}:${localM}`;
        const display24h = `${String(localH24).padStart(2, '0')}:${localM}`;

        let display = display24h;
        if (month && day) {
          display = `${localMonth}月${localDay}日 ${display24h}`;
        }

        return {
          epoch: finalEpoch,
          date: finalDate,
          display,
          display12h: month && day ? `${localMonth}月${localDay}日 ${display12h}` : display12h,
          isUtcCorrected: isUtc
        };
      } catch (e) {
        return null;
      }
    }

    // 向后兼容的 buildDate：委托给 resolveResetDateTime
    buildDate(params) {
      const resolved = this.resolveResetDateTime(params);
      return resolved ? resolved.date : null;
    }

    // 关键字文本搜索 (TreeWalker，带节点上限防止超大 DOM 卡顿)，回溯至有意义的容器
    findElementsByKeyword(keywordRegex, maxNodes = 2000) {
      const found = [];
      try {
        const walker = document.createTreeWalker(
          document.body || document.documentElement,
          NodeFilter.SHOW_TEXT,
          {
            acceptNode(node) {
              if (!node.nodeValue || node.nodeValue.length > 300) return NodeFilter.FILTER_REJECT;
              return keywordRegex.test(node.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
            }
          }
        );
        let count = 0;
        let node = walker.nextNode();
        while (node && count < maxNodes) {
          count += 1;
          // 从文本节点向上回溯，找到文本量适中的祖先容器（提示条通常很短）
          let el = node.parentElement;
          let depth = 0;
          while (el && depth < 6) {
            const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
            if (t.length > 16) {
              if (t.length <= 300) { found.push(el); }
              break;
            }
            el = el.parentElement;
            depth += 1;
          }
          node = walker.nextNode();
        }
      } catch (e) {}
      return found;
    }

    // ============ Google 原生“用量限额”弹窗嗅探 (手动打开弹窗时的高价值同步) ============
    scrapeRealQuotaFromDom() {
      const now = Date.now();
      if (now - this._lastDialogScan < 3000) return; // 3s 节流
      this._lastDialogScan = now;

      const dialogs = document.querySelectorAll('[role="dialog"], [role="region"], mat-dialog-container, .cdk-overlay-container [role="presentation"]');
      for (const el of dialogs) {
        const text = el.innerText || el.textContent || '';
        const parsed = this.parseQuotaText(text);
        if (parsed && (parsed.currentPct !== null || parsed.weeklyPct !== null)) {
          let curReset = parsed.currentReset || this.sessionData.realQuota.currentResetTime;
          let weekReset = parsed.weeklyReset || this.sessionData.realQuota.weeklyResetTime;
          const five = this.parseDomCycleReset(parsed.currentReset);
          if (five) curReset = five.display;
          if (parsed.weeklyReset) {
            const locW = this.toLocalResetTime(parsed.weeklyReset);
            if (locW) weekReset = locW.display;
          }

          this.updateRealQuota({
            currentUsagePercent: parsed.currentPct,
            currentResetTime: curReset,
            currentResetRaw: parsed.currentReset,
            weeklyUsagePercent: parsed.weeklyPct,
            weeklyResetTime: weekReset,
            fiveResetEpoch: five?.epoch,
            weeklyResetEpoch: this.toLocalResetTime(parsed.weeklyReset)?.epoch,
            resetSource: 'native-dialog',
            fetchedAt: now,
            isReal: true
          });
          break;
        }
      }
    }

    parseDomCycleReset(text) {
      const quota = this.sessionData.realQuota;
      const now = Date.now();
      const expired = Number.isFinite(quota.fiveResetEpoch) && quota.fiveResetEpoch <= now;
      if (expired) {
        if (!text || text === quota.currentResetTime || text === quota.currentResetRaw) return null;
        const candidate = this.toLocalResetTime(text, false);
        if (candidate && candidate.epoch > now && candidate.epoch <= now + 5 * 3600000 + 60000) return candidate;
        return null;
      }
      return this.toLocalResetTime(text);
    }

    mergeQuota(data) {
      const previous = this.sessionData.realQuota;
      const next = { ...previous, ...data };
      const now = Date.now();
      let confirmed = false;
      for (const [key, pct, label, epoch] of quotaCycles) {
        const before = previous[epoch];
        const after = data[epoch];
        const hasBefore = Number.isFinite(before);
        const hasAfter = Number.isFinite(after);
        const expired = hasBefore && before <= now;
        const validWindow = !hasBefore || (hasAfter ? after >= before && (!expired || after > now) : !expired);
        const canUse = Number.isFinite(data[pct]) && validWindow;
        if (!canUse) {
          next[pct] = previous[pct];
          next[key + 'FetchedAt'] = previous[key + 'FetchedAt'];
          next[label] = previous[label];
          next[epoch] = previous[epoch];
          if (key === 'five') next.currentResetRaw = previous.currentResetRaw;
        } else {
          if (!hasAfter || after > now) confirmed = true;
          const sameStaticDialogReading = data.resetSource === 'native-dialog'
            && Number.isFinite(previous[key + 'FetchedAt'])
            && previous[pct] === data[pct]
            && ((hasAfter && hasBefore && after === before) || (!hasAfter && (data[label] || previous[label]) === previous[label]));
          next[key + 'FetchedAt'] = sameStaticDialogReading
            ? previous[key + 'FetchedAt']
            : (data[key + 'FetchedAt'] ?? data.fetchedAt ?? now);
          if (expired && hasAfter && after > now) this.sessionData.quotaReset = { cycle: key, at: now };
          next[epoch] = hasAfter ? after : before;
          next[label] = data[label] || previous[label];
          if (key === 'five' && (expired || data.resetSource === 'usage-ledger')) this.sessionData.rateLimited = data[pct] >= 100;
        }
      }
      if (data.resetSource === 'native-dialog' && Number.isFinite(previous.fetchedAt)) {
        const maxCycleAt = Math.max(
          Number.isFinite(next.fiveFetchedAt) ? next.fiveFetchedAt : 0,
          Number.isFinite(next.weeklyFetchedAt) ? next.weeklyFetchedAt : 0
        );
        if (maxCycleAt > 0 && maxCycleAt <= previous.fetchedAt) {
          next.fetchedAt = previous.fetchedAt;
        }
      }
      this.sessionData.realQuota = next;
      const future = quotaCycles.map(([, , , epoch]) => next[epoch]).filter(value => value > now);
      if (future.length) {
        const nearest = Math.min(...future);
        this.sessionData.resetTimestamp = nearest;
        this.sessionData.nearestResetIsWeekly = nearest === next.weeklyResetEpoch && nearest !== next.fiveResetEpoch;
      }
      return confirmed;
    }

    updateRealQuota(data) {
      if (!data) return;
      const confirmed = this.mergeQuota({ ...data, isReal: true, fetchedAt: Date.now() });
      this.notify();
      console.log('[Catstella] 成功捕获 Google 官方真实额度:', this.sessionData.realQuota);
      return confirmed;
    }

    markChangedMessages(records) {
      const index = this._metrics;
      const { dirty, groups } = index;
      const track = el => {
        dirty.add(el);
        if (groups[1].sizes.has(el) || el.matches(messageSelectors[1])) index.orderDirty = true;
      };
      let contentChanged = false;
      const tracked = el => groups.some(group => group.sizes.has(el));
      const visit = node => {
        if (node.nodeType !== 1) return;
        if (tracked(node) || node.matches(messageSelector)) track(node);
        if (node.childElementCount) node.querySelectorAll(messageSelector).forEach(track);
      };
      for (const record of records) {
        const target = record.target;
        if (record.type === 'attributes') {
          if (tracked(target) || target.matches(messageSelector)) track(target);
          continue;
        }
        contentChanged = true;
        // Text changes can affect both a thought block and its enclosing reply.
        for (let el = target; el; el = el.parentElement) {
          if (tracked(el)) dirty.add(el);
        }
        record.addedNodes.forEach(visit);
        record.removedNodes.forEach(visit);
      }
      return contentChanged || dirty.size > 0;
    }

    scanDomMetrics() {
      if (document.hidden) return;
      let index = this._metrics;
      if (!index) {
        index = { dirty: new Set(), groups: [], last: null, replyText: '' };
        for (const selector of messageSelectors) {
          const group = { selector, sizes: new Map(), total: 0 };
          document.querySelectorAll(selector).forEach(el => {
            const text = el.textContent || '';
            group.sizes.set(el, text.length);
            group.total += text.length;
            if (selector === messageSelectors[1]) {
              index.last = el;
              index.replyText = text;
            }
          });
          index.groups.push(group);
        }
        if (this._messageObserver) this._metrics = index;
      } else {
        if (!index.dirty.size) return;
        const replies = index.groups[1].sizes;
        for (const el of index.dirty) {
          for (const group of index.groups) {
            const old = group.sizes.get(el) ?? 0;
            if (!el.isConnected || !el.matches(group.selector)) {
              if (group.sizes.delete(el)) group.total -= old;
              continue;
            }
            const text = el.textContent || '';
            group.sizes.set(el, text.length);
            group.total += text.length - old;
            if (group.sizes === replies && el === index.last) index.replyText = text;
          }
        }
        // Re-evaluate document order only when nodes move, appear or disappear.
        if (index.orderDirty) {
          index.orderDirty = false;
          let last = null;
          for (const el of replies.keys()) {
            if (!last || (last.compareDocumentPosition(el) & 4)) last = el;
          }
          if (last !== index.last) index.replyText = last?.textContent || '';
          index.last = last;
        }
        index.dirty.clear();
      }

      const [users, replies, thinking] = index.groups;
      const turns = Math.max(users.sizes.size, replies.sizes.size);
      const state = this.sessionData;
      if (turns !== state.turns || users.total !== state.userPromptChars ||
          replies.total !== state.modelOutputChars || thinking.total !== state.thinkingChars) {
        state.turns = turns;
        state.userPromptChars = users.total;
        state.modelOutputChars = replies.total;
        state.thinkingChars = thinking.total;
        this.notify();
      }
    }

    detectRateLimitFromDom() {
      const alertElements = document.querySelectorAll('[role="alert"], .snack-bar, .toast, .banner, [data-test-id="error-message"]');
      for (const el of alertElements) {
        const text = el.textContent || '';
        const isExhausted = /已达到(用量|限额)?上限|用量已(达|到)上限|已达限额|达到限额|quota\s*exceeded|usage\s*limit\s*reached|rate\s*limited/i.test(text);
        const isInfoOnly = /将在.*重置|将于.*重置|resets?\s*at/i.test(text);
        if (isExhausted && !isInfoOnly) {
          this.triggerRateLimit(text);
          break;
        }
      }
    }

    // explicitResetAt: 由提示条/弹窗解析出的真实重置时间戳 (可选)
    triggerRateLimit(reason = '', explicitResetAt = null) {
      if (this.sessionData.rateLimited && !explicitResetAt) return;
      this.sessionData.rateLimited = true;
      this.sessionData.status = 'rate_limited';

      let resetMs = 3 * 60 * 60 * 1000;
      const matchHours = reason.match(/(\d+)\s*(?:hour|小时|hr)/i);
      if (matchHours) resetMs = parseInt(matchHours[1], 10) * 3600 * 1000;
      const matchMin = reason.match(/(\d+)\s*(?:minute|分钟|min)/i);
      if (matchMin) resetMs = parseInt(matchMin[1], 10) * 60 * 1000;

      this.sessionData.resetTimestamp = explicitResetAt || (Date.now() + resetMs);
      this.notify();
    }

    tickQuotaCountdown() {
      if (document.hidden) return;
      const state = this.sessionData;
      const now = Date.now();
      const expired = quotaCycles.filter(([, , , epoch]) => Number.isFinite(state.realQuota[epoch]) && state.realQuota[epoch] <= now);
      const alertExpired = state.resetTimestamp && state.resetTimestamp <= now;
      if (alertExpired) {
        const future = quotaCycles.map(([, , , epoch]) => state.realQuota[epoch]).filter(epoch => epoch > now);
        state.resetTimestamp = future.length ? Math.min(...future) : null;
        // An expired hint with no official cycle no longer proves rate limiting.
        if (!expired.length) state.rateLimited = false;
      }
      const seconds = state.resetTimestamp ? Math.ceil((state.resetTimestamp - now) / 1000) : 0;
      const countdown = seconds > 0 ? [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
        .map(part => String(part).padStart(2, '0')).join(':') : '';
      const changed = countdown !== state.resetCountdownText || alertExpired || expired.some(([key]) => !state.realQuota[`${key}Pending`]);
      state.resetCountdownText = countdown;
      if (changed) this.notify();
      const signature = expired.map(([key, , , epoch]) => `${key}:${state.realQuota[epoch]}`).join('|');
      if ((signature || alertExpired) && !this._ledgerInFlight &&
          (signature !== this._resetRefreshSignature || now - (this._resetRefreshAt ?? -Infinity) >= 30000)) {
        this._resetRefreshSignature = signature;
        this._resetRefreshAt = now;
        void this.refreshUsageLedger('after-reset', true);
      }
    }

    startCountdownTimer() {
      setInterval(() => this.tickQuotaCountdown(), 1000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) this.tickQuotaCountdown();
      });
      window.addEventListener('focus', () => this.tickQuotaCountdown());
    }

    initUrlListener() {
      setInterval(() => { if (!document.hidden) this.checkRoute(); }, 800);
    }

    checkRoute() {
      const newChatId = this.extractChatId();
      const scope = this.accountScope();
      if (newChatId === this.currentChatId && scope === this.currentScope) return;
      if (scope !== this.currentScope) {
        this.currentScope = scope;
        // Revoke old account's reader lease immediately; wait for background election on the new scope.
        this._isQuotaReader = false;
        this._accountGeneration++;
        this._ledgerInFlight = false;
        this._ledgerRequest = null;
        this._ledgerFailCount = 0;
        delete this.sessionData.quotaReset;
        if (this._ledgerPendingTimer) {
          clearTimeout(this._ledgerPendingTimer);
          this._ledgerPendingTimer = null;
        }
        this.sessionData.realQuota = {};
        this.sessionData.rateLimited = false;
        this.sessionData.resetTimestamp = null;
        this.sessionData.resetCountdownText = '';
        this._lastLedgerAt = 0;
        this._resetRefreshSignature = null;
        this._resetRefreshAt = -Infinity;
      }
      this.currentChatId = newChatId;
      this._metrics = null;
      this.__turnLastUq = -1;
      this.__turnLastText = '';
      this.__turnPending = false;
      Object.assign(this.sessionData, {
        chatId: newChatId, turns: 0, userPromptChars: 0, modelOutputChars: 0,
        thinkingChars: 0, promptTokensEst: 0, outputTokensEst: 0,
        thinkingTokensEst: 0, totalTokensEst: 0
      });
      this.notify();
      this.scheduleScrape();
    }
  }

  try {
    window.__KIMINO_TRACKER__ = new KiminoTracker();
  } catch (e) {
    console.error('[Catstella] 追踪器初始化失败 (不影响桌宠与皮肤):', e);
  }
})();
