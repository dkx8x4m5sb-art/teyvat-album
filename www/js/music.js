/* ==========================================================================
   music.js —— 音乐引擎
   三个音源层级，按可用性降级：
     1. 当前卷册在活动页自带的配乐（chapter_bgm）
     2. 活动页原声 assets/theme.mp3（官方页面本身使用的 BGM）
     3. Web Audio 实时合成的氛围乐（离线兜底，非任何原曲采样）
   theme.mp3 取自活动页公开资源，仅随本粉丝应用离线缓存，不再分发。
   ========================================================================== */
(function () {
  'use strict';

  const SLOTS = ['dawn', 'day', 'dusk', 'night'];
  const SLOT_LABEL = { dawn: '黎明', day: '白昼', dusk: '黄昏', night: '夜晚' };

  /* 四个时段各自的和弦骨架（根音 Hz / 三音 / 五音），整体偏五声，避免明显大小调 */
  const SCALE = {
    dawn: [261.63, 293.66, 329.63, 392.00, 440.00],
    day: [293.66, 329.63, 369.99, 440.00, 493.88],
    dusk: [220.00, 246.94, 293.66, 329.63, 392.00],
    night: [196.00, 220.00, 261.63, 293.66, 349.23],
  };

  const TEMPO = { dawn: 58, day: 66, dusk: 52, night: 44 };

  /* 音质档位 → 合成链低通截止频率（音质越高，高频保留越多、泛音越完整） */
  const QUALITY_CUT = { standard: 3200, high: 7200, lossless: 16000 };

  const QUALITY_LABEL = { standard: '标准', high: '高', lossless: '无损' };

  const THEME_SRC = 'assets/theme.mp3';
  const THEME_NAME = 'Eternal Anamnesis';

  function pickSlot(d = new Date()) {
    const h = d.getHours() + d.getMinutes() / 60;
    if (h >= 5 && h < 8) return 'dawn';
    if (h >= 8 && h < 17) return 'day';
    if (h >= 17 && h < 19.5) return 'dusk';
    return 'night';
  }

  const Music = {
    ctx: null,
    master: null,
    rev: null,
    lp: null,
    timer: null,
    slot: 'night',
    playing: false,
    mode: 'idle',        // idle | chapter | theme | synth
    volume: 0.45,
    quality: 'lossless',
    enabled: true,
    chapterEl: null,
    chapterSrc: '',
    themeEl: null,
    themeFailed: false,
    trackName: '',

    get slotLabel() { return SLOT_LABEL[this.slot] || ''; },
    get qualityLabel() { return QUALITY_LABEL[this.quality] || '无损'; },

    init(opts) {
      this.volume = opts && typeof opts.volume === 'number' ? opts.volume : 0.45;
      this.enabled = !(opts && opts.enabled === false);
      this.slot = pickSlot();
      return this.slot;
    },

    /* ---------- 音量 ---------- */
    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, v));
      if (this.master && this.ctx) {
        this.master.gain.setTargetAtTime(this.volume * 0.5, this.ctx.currentTime, 0.2);
      }
      if (this.chapterEl) this.chapterEl.volume = this.volume;
      if (this.themeEl) this.themeEl.volume = this.volume;
    },

    setQuality(q) {
      this.quality = q || 'lossless';
      if (this.lp && this.ctx) {
        this.lp.frequency.setTargetAtTime(QUALITY_CUT[this.quality] || 16000, this.ctx.currentTime, 0.15);
      }
    },

    ensureCtx() {
      if (this.ctx) return this.ctx;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume * 0.5;

      // 简易混响：程序生成的指数衰减脉冲
      const len = Math.floor(this.ctx.sampleRate * 3.2);
      const buf = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.4);
        }
      }
      this.rev = this.ctx.createConvolver();
      this.rev.buffer = buf;
      const revGain = this.ctx.createGain();
      revGain.gain.value = 0.55;
      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = QUALITY_CUT[this.quality] || 16000;
      lp.Q.value = 0.4;
      this.lp = lp;

      this.master.connect(lp);
      lp.connect(this.ctx.destination);
      this.master.connect(this.rev);
      this.rev.connect(revGain);
      revGain.connect(lp);
      return this.ctx;
    },

    /* ---------- 合成器 ---------- */
    tone(freq, when, dur, gain, type) {
      const ctx = this.ctx;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const f = ctx.createBiquadFilter();
      o.type = type || 'sine';
      o.frequency.value = freq;
      f.type = 'lowpass';
      f.frequency.value = 1600;
      g.gain.setValueAtTime(0.0001, when);
      g.gain.exponentialRampToValueAtTime(gain, when + 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
      o.connect(f); f.connect(g); g.connect(this.master);
      o.start(when);
      o.stop(when + dur + 0.1);
    },

    bar() {
      if (!this.playing || this.mode !== 'synth' || !this.ctx) return;
      const ctx = this.ctx;
      const now = ctx.currentTime + 0.05;
      const sc = SCALE[this.slot];
      const beat = 60 / TEMPO[this.slot];
      const barLen = beat * 4;

      const root = sc[0] / 2;
      this.tone(root, now, barLen * 1.1, 0.26, 'sine');
      this.tone(root * 1.5, now + 0.02, barLen * 0.9, 0.1, 'triangle');

      const seq = [0, 2, 4, 3, 1, 3];
      seq.forEach((n, i) => {
        const t = now + barLen * (i / seq.length) + (Math.random() * 0.02);
        const oct = i % 2 === 0 ? 1 : 2;
        this.tone(sc[n] * oct, t, beat * 1.6, 0.055 + Math.random() * 0.02, 'sine');
      });

      if (Math.random() > 0.35) {
        const n = Math.floor(Math.random() * sc.length);
        this.tone(sc[n] * 4, now + barLen * 0.6, beat * 2.2, 0.022, 'sine');
      }

      this.timer = setTimeout(() => this.bar(), barLen * 1000 - 40);
    },

    startSynth() {
      this.ensureCtx();
      if (!this.ctx) return false;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      this.mode = 'synth';
      this.playing = true;
      this.trackName = `${SLOT_LABEL[this.slot]} · 氛围`;
      clearTimeout(this.timer);
      this.bar();
      return true;
    },

    stopSynth() {
      clearTimeout(this.timer);
      this.timer = null;
      if (this.ctx && this.ctx.state === 'running') {
        setTimeout(() => {
          if (!this.playing && this.mode !== 'synth') this.ctx.suspend().catch(() => {});
        }, 900);
      }
    },

    /* ---------- 音频元素 ---------- */
    stopEls(keep) {
      [this.chapterEl, this.themeEl].forEach((el) => {
        if (el && el !== keep) {
          try { el.pause(); } catch (e) { /* 忽略 */ }
        }
      });
    },

    async playEl(el, src, name, mode, loop) {
      if (!el) return false;
      el.loop = loop !== false;
      el.volume = this.volume;
      if (el.src !== src && el.getAttribute('src') !== src) el.src = src;
      try {
        await el.play();
        this.mode = mode;
        this.playing = true;
        this.trackName = name || '';
        return true;
      } catch (e) {
        return false;
      }
    },

    /** 某卷自带配乐 */
    async playChapter(src, name) {
      if (!this.enabled || !src) return false;
      if (!this.chapterEl) {
        this.chapterEl = new Audio();
        this.chapterEl.preload = 'auto';
      }
      if (this.mode === 'chapter' && this.chapterSrc === src && !this.chapterEl.paused) return true;
      clearTimeout(this.timer);
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
      this.stopEls(this.chapterEl);
      this.chapterSrc = src;
      const ok = await this.playEl(this.chapterEl, src, name || '本卷配乐', 'chapter');
      if (!ok) this.chapterSrc = '';
      return ok;
    },

    /** 活动页原声 */
    async playTheme() {
      if (!this.enabled || this.themeFailed) return false;
      if (!this.themeEl) {
        this.themeEl = new Audio();
        this.themeEl.preload = 'auto';
        this.themeEl.addEventListener('error', () => { this.themeFailed = true; });
      }
      if (this.mode === 'theme' && !this.themeEl.paused) return true;
      clearTimeout(this.timer);
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
      this.stopEls(this.themeEl);
      const ok = await this.playEl(this.themeEl, THEME_SRC, THEME_NAME, 'theme');
      if (!ok) this.themeFailed = true;
      return ok;
    },

    /* ---------- 控制 ---------- */
    async play(opts) {
      if (!this.enabled) return false;
      const slot = pickSlot();
      if (slot !== this.slot) this.slot = slot;
      if (opts && opts.chapterSrc) {
        if (await this.playChapter(opts.chapterSrc, opts.chapterName)) return true;
      }
      if (await this.playTheme()) return true;
      return this.startSynth();
    },

    pause() {
      this.playing = false;
      this.mode = 'idle';
      this.stopEls(null);
      clearTimeout(this.timer);
      this.timer = null;
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    },

    async resume() {
      if (!this.enabled) return;
      this.playing = true;
      if (this.mode === 'chapter' && this.chapterEl) {
        await this.chapterEl.play().catch(() => this.startSynth());
        return;
      }
      if (this.mode === 'theme' && this.themeEl) {
        await this.themeEl.play().catch(() => this.startSynth());
        return;
      }
      if (!(await this.playTheme())) this.startSynth();
    },

    /** 时段变化时切换（界面换肤；音乐层只有合成器需要重排） */
    applySlot(slot) {
      if (slot === this.slot) return;
      this.slot = slot;
      if (!this.playing) return;
      if (this.mode === 'chapter' || this.mode === 'theme') return;
      clearTimeout(this.timer);
      this.startSynth();
    },

    /** 每分钟校正一次时段 */
    watch(onChange) {
      let last = this.slot;
      setInterval(() => {
        const s = pickSlot();
        if (s !== last) {
          last = s;
          this.applySlot(s);
          if (onChange) onChange(s);
        }
      }, 60000);
    },
  };

  window.Music = Music;
  window.Music.pickSlot = pickSlot;
  window.Music.SLOT_LABEL = SLOT_LABEL;
})();
