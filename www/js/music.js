/* ==========================================================================
   music.js —— 时段音乐引擎
   三个音源层级，按可用性降级：
     1. 当前卷册在活动页自带的配乐（chapter_bgm）
     2. Web Audio 实时合成的氛围乐（四时段不同调式）
   说明：官方原声为受版权保护的录音制品，不随应用分发；此处合成音为非采样原创。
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
    timer: null,
    slot: 'night',
    playing: false,
    volume: 0.45,
    quality: 'lossless',
    enabled: true,
    chapterEl: null,
    chapterSrc: '',

    get slotLabel() { return SLOT_LABEL[this.slot] || ''; },

    init(opts) {
      this.volume = opts && typeof opts.volume === 'number' ? opts.volume : 0.45;
      this.enabled = !(opts && opts.enabled === false);
      this.slot = pickSlot();
      return this.slot;
    },

    /* ---------- 音量 ---------- */
    setVolume(v) {
      this.volume = Math.max(0, Math.min(1, v));
      if (this.master) {
        this.master.gain.setTargetAtTime(this.volume * 0.5, this.ctx.currentTime, 0.2);
      }
      if (this.chapterEl) this.chapterEl.volume = this.volume;
    },

    setQuality(q) {
      this.quality = q || 'lossless';
      if (this.lp && this.ctx) {
        this.lp.frequency.setTargetAtTime(
          QUALITY_CUT[this.quality] || 16000, this.ctx.currentTime, 0.15);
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

    /* ---------- 单音 ---------- */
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

    /* ---------- 一小节 ---------- */
    bar() {
      if (!this.playing || !this.ctx) return;
      const ctx = this.ctx;
      const now = ctx.currentTime + 0.05;
      const sc = SCALE[this.slot];
      const beat = 60 / TEMPO[this.slot];
      const barLen = beat * 4;

      // 低音铺底
      const root = sc[0] / 2;
      this.tone(root, now, barLen * 1.1, 0.26, 'sine');
      this.tone(root * 1.5, now + 0.02, barLen * 0.9, 0.1, 'triangle');

      // 琶音（每小节 6 个音，位置随机偏移以打破机械感）
      const seq = [0, 2, 4, 3, 1, 3];
      seq.forEach((n, i) => {
        const t = now + barLen * (i / seq.length) + (Math.random() * 0.02);
        const oct = i % 2 === 0 ? 1 : 2;
        this.tone(sc[n] * oct, t, beat * 1.6, 0.055 + Math.random() * 0.02, 'sine');
      });

      // 高音点缀
      if (Math.random() > 0.35) {
        const n = Math.floor(Math.random() * sc.length);
        this.tone(sc[n] * 4, now + barLen * 0.6, beat * 2.2, 0.022, 'sine');
      }

      this.timer = setTimeout(() => this.bar(), barLen * 1000 - 40);
    },

    /* ---------- 控制 ---------- */
    startSynth() {
      this.ensureCtx();
      if (!this.ctx) return;
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      this.stopChapter();
      this.playing = true;
      clearTimeout(this.timer);
      this.bar();
    },

    stopSynth() {
      clearTimeout(this.timer);
      this.timer = null;
      if (this.ctx && this.ctx.state === 'running') {
        // 留出自然衰减，避免硬切
        setTimeout(() => { if (!this.playing) this.ctx.suspend().catch(() => {}); }, 900);
      }
    },

    stopChapter() {
      if (this.chapterEl) {
        try { this.chapterEl.pause(); } catch (e) { /* 忽略 */ }
      }
    },

    /** 播放某卷自带配乐 */
    async playChapter(src, name) {
      if (!this.enabled || !src) return false;
      if (!this.chapterEl) {
        this.chapterEl = new Audio();
        this.chapterEl.loop = true;
        this.chapterEl.preload = 'auto';
        this.chapterEl.crossOrigin = 'anonymous';
      }
      if (this.chapterSrc === src && !this.chapterEl.paused) return true;
      clearTimeout(this.timer);
      this.playing = true;
      if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
      this.chapterSrc = src;
      this.chapterEl.src = src;
      this.chapterEl.volume = this.volume;
      this.chapterEl.dataset.name = name || '';
      try {
        await this.chapterEl.play();
        return true;
      } catch (e) {
        this.chapterSrc = '';
        return false;
      }
    },

    async play(opts) {
      if (!this.enabled) return;
      const slot = pickSlot();
      if (slot !== this.slot) this.slot = slot;
      if (opts && opts.chapterSrc) {
        const ok = await this.playChapter(opts.chapterSrc, opts.chapterName);
        if (ok) return;
      }
      this.startSynth();
    },

    pause() {
      this.playing = false;
      this.stopChapter();
      this.stopSynth();
    },

    resume() {
      if (!this.enabled) return;
      this.playing = true;
      if (this.chapterSrc) {
        this.chapterEl.play().catch(() => this.startSynth());
      } else {
        this.startSynth();
      }
    },

    /** 时段变化时切换 */
    applySlot(slot) {
      if (slot === this.slot) return;
      this.slot = slot;
      if (!this.playing) return;
      if (this.chapterSrc) return; // 卷册配乐优先，不打断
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
