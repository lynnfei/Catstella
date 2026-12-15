(function (root) {
  const retryDelay = 60_000;

  class AmbientChatter {
    constructor({ allowed, speak, pick, delay = () => (12 + Math.random() * 13) * 60_000, clock = Date.now }) {
      Object.assign(this, { allowed, speak, pick, delay, clock });
      this.enabled = false;
      this.paused = false;
      this.revision = 0;
      this.dueAt = 0;
      this.cooldownUntil = 0;
      this.lastLine = null;
    }
    configure(enabled) {
      if (this.enabled === enabled) return;
      this.enabled = enabled;
      this.reset();
    }
    setPaused(paused) {
      if (this.paused === paused) return;
      this.paused = paused;
      if (paused) {
        this.cancel();
      } else {
        const remaining = this.dueAt - this.clock();
        this.reset(remaining > 0 ? remaining : undefined);
      }
    }
    cancel() {
      clearTimeout(this.timer);
      this.revision++;
    }
    reset(wait) {
      this.cancel();
      if (!this.enabled) {
        this.dueAt = 0;
        return;
      }
      if (this.paused) return;
      const now = this.clock();
      const delay = Math.max(wait ?? this.delay(), this.cooldownUntil - now);
      const revision = this.revision;
      this.dueAt = now + delay;
      this.timer = setTimeout(() => this.trySpeak(revision), delay);
    }
    expired() {
      return this.clock() - this.dueAt >= retryDelay;
    }
    async trySpeak(revision) {
      if (revision !== this.revision) return;
      // A suspended webview can deliver an expired timeout on wake.
      if (this.expired()) {
        this.reset();
        return;
      }
      let allowed = false;
      try { allowed = await this.allowed(); } catch {}
      if (revision !== this.revision) return;
      if (this.expired()) {
        this.reset();
        return;
      }
      if (!allowed) {
        this.reset(retryDelay);
        return;
      }
      const picked = this.pick?.(this.lastLine) ?? AmbientChatter.pickLine(this.lastLine);
      this.lastLine = typeof picked === 'object' && picked ? picked.text : picked;
      const cooldown = this.delay();
      this.cooldownUntil = this.clock() + cooldown;
      this.reset(cooldown);
      this.speak(picked);
    }
  }
  const lines = [
    '星星也会休息，本喵刚刚替它值了会儿班。',
    '今天的星光够亮了，剩下的明天再攒。',
    '小小伸个懒腰，尾巴也要算上。',
    '本喵悄悄记下了一个愿望：晚饭多一条鱼。',
    '路过一颗小行星，顺手给它起名叫糯米。',
    '刚整理了猫耳朵，灵感的接收信号满格。'
  ];
  function defaultPickLine(previous) {
    const pool = lines.filter(line => line !== previous);
    return pool[Math.floor(Math.random() * pool.length)];
  }
  AmbientChatter.pickLine = defaultPickLine;
  // Desktop and browser use separate local counters but the same idle-only draw.
  // All count lines together weigh slightly less than one ordinary line.
  AmbientChatter.createPatPicker = () => {
    let lastCount, lastWasPat = false;
    return (pats, now = new Date(), regular = lines.length, random = Math.random) => {
      const {headPatDay: day, headPatToday: today, headPatTotal: total} = pats || {};
      const localDay = [now.getFullYear(), now.getMonth()+1, now.getDate()].join('-');
      const validDay = typeof day === 'string' && /^\d{4}-\d{1,2}-\d{1,2}$/.test(day) &&
        day.split('-').map(Number).join('-') === localDay;
      const key = localDay + ':' + today;
      if (!validDay || !Number.isSafeInteger(today) || today < 12 || key === lastCount ||
          lastWasPat || random() >= 0.8 / (regular + 0.8)) {
        lastWasPat = false;
        return null;
      }
      lastCount = key;
      lastWasPat = true;
      const count = Number.isSafeInteger(total) && total >= today ? total : null;
      const milestone = count === 50 || (count !== null && count % 100 === 0);
      return { category: milestone ? 'petReflection' : 'petDaily', fields: { count, today } };
    };
  };
  if (typeof module === 'object' && module.exports) module.exports = AmbientChatter;
  else root.CatstellaChatter = AmbientChatter;
})(typeof window === 'object' ? window : globalThis);
