/**
 * Dynamic Adaptive Multi-Track Web Audio Synthesizer & Lookahead Sequencer
 * - 128 BPM 4-bar D-minor progression (Dm -> Bb -> C -> A)
 * - 4 smoothly-ramped adaptive stems: reconBus, actionBus, feverBus, bossBus
 * - Master DynamicsCompressor + reusable mono white-noise AudioBuffer
 * - 100% safe in headless Node environments where AudioContext is unavailable
 */

const STEP_SEC = 60 / 128 / 4; // 16th note at 128 BPM (~0.1171875s)
const LOOKAHEAD_MS = 25;
const SCHEDULE_AHEAD_SEC = 0.12;

// 4-bar D-minor progression: Dm -> Bb -> C -> A
const CHORD_BARS = [
  {
    bass: 73.42, // D2
    pad: [146.83, 174.61, 220.0], // D3, F3, A3
    arp: [293.66, 349.23, 440.0, 587.33], // D4, F4, A4, D5
    lead: [587.33, 659.25, 698.46, 880.0, 1046.5, 880.0, 698.46, 659.25],
    boss: [146.83, 220.0, 349.23],
  },
  {
    bass: 58.27, // Bb1
    pad: [116.54, 146.83, 174.61], // Bb2, D3, F3
    arp: [233.08, 293.66, 349.23, 466.16], // Bb3, D4, F4, Bb4
    lead: [466.16, 587.33, 698.46, 932.33, 880.0, 698.46, 587.33, 698.46],
    boss: [116.54, 174.61, 293.66],
  },
  {
    bass: 65.41, // C2
    pad: [130.81, 164.81, 196.0], // C3, E3, G3
    arp: [261.63, 329.63, 392.0, 523.25], // C4, E4, G4, C5
    lead: [523.25, 659.25, 783.99, 1046.5, 987.77, 783.99, 659.25, 783.99],
    boss: [130.81, 196.0, 329.63],
  },
  {
    bass: 55.0, // A1
    pad: [110.0, 138.59, 164.81], // A2, C#3, E3
    arp: [220.0, 277.18, 329.63, 440.0], // A3, C#4, E4, A4
    lead: [440.0, 554.37, 659.25, 880.0, 1108.73, 880.0, 659.25, 554.37],
    boss: [110.0, 164.81, 277.18],
  },
];

const ARP_PATTERN = [0, 1, 2, 3, 2, 1, 3, 0, 1, 2, 3, 1, 2, 3, 0, 2];
const LEAD_STEPS = new Set([0, 2, 4, 6, 8, 10, 12, 14]);
const BOSS_STAB_STEPS = new Set([0, 3, 6, 8, 11, 14]);

class CyberSfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.bgmEnabled = true;

    this.sfxGain = null;
    this.bgmGain = null;
    this.compressor = null;
    this.masterGain = null;

    this.reconBus = null;
    this.actionBus = null;
    this.feverBus = null;
    this.bossBus = null;

    this.noiseBuffer = null;
    this.seqTimer = null;
    this.nextStepTime = 0;
    this.currentStep = 0;

    this.lastShotAt = 0;
    this.lastRailgunAt = 0;

    this.musicState = {
      waveActive: false,
      fever: false,
      bossAlive: false,
      paused: false,
    };
    this._appliedMusicState = null;
  }

  unlock() {
    if (typeof window === 'undefined') return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      this.ctx = new AudioCtx();

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = this.muted ? 0 : 0.90;

      this.bgmGain = this.ctx.createGain();
      this.bgmGain.gain.value = this.bgmEnabled ? (this.musicState.paused ? 0.08 : 0.32) : 0;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -16;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 6;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.18;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;

      this.sfxGain.connect(this.compressor);
      this.bgmGain.connect(this.compressor);
      this.compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      // 4 adaptive stem sub-busses
      this.reconBus = this.ctx.createGain();
      this.reconBus.gain.value = 0.9;
      this.reconBus.connect(this.bgmGain);

      this.actionBus = this.ctx.createGain();
      this.actionBus.gain.value = this.musicState.waveActive ? 0.85 : 0;
      this.actionBus.connect(this.bgmGain);

      this.feverBus = this.ctx.createGain();
      this.feverBus.gain.value = this.musicState.fever ? 0.72 : 0;
      this.feverBus.connect(this.bgmGain);

      this.bossBus = this.ctx.createGain();
      this.bossBus.gain.value = this.musicState.bossAlive ? 0.82 : 0;
      this.bossBus.connect(this.bgmGain);

      // Reusable 1.0s mono white-noise AudioBuffer
      const sampleRate = this.ctx.sampleRate || 44100;
      const buf = this.ctx.createBuffer(1, sampleRate, sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = Math.random() * 2 - 1;
      }
      this.noiseBuffer = buf;

      this.nextStepTime = this.ctx.currentTime + 0.05;
      this.seqTimer = setInterval(() => this._schedulerTick(), LOOKAHEAD_MS);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx && this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this.muted ? 0 : 0.90, this.ctx.currentTime, 0.025);
    }
    return this.muted;
  }

  toggleBgm() {
    this.bgmEnabled = !this.bgmEnabled;
    this._syncMusicMix(true);
    return this.bgmEnabled;
  }

  setMusicState({ waveActive = false, fever = false, bossAlive = false, paused = false } = {}) {
    this.musicState.waveActive = Boolean(waveActive);
    this.musicState.fever = Boolean(fever);
    this.musicState.bossAlive = Boolean(bossAlive);
    this.musicState.paused = Boolean(paused);
    this._syncMusicMix(false);
  }

  _syncMusicMix(force = false) {
    if (!this.ctx || !this.bgmGain) return;
    const s = this.musicState;
    const prev = this._appliedMusicState;
    if (
      !force &&
      prev &&
      prev.waveActive === s.waveActive &&
      prev.fever === s.fever &&
      prev.bossAlive === s.bossAlive &&
      prev.paused === s.paused &&
      prev.bgmEnabled === this.bgmEnabled
    ) {
      return;
    }

    this._appliedMusicState = {
      waveActive: s.waveActive,
      fever: s.fever,
      bossAlive: s.bossAlive,
      paused: s.paused,
      bgmEnabled: this.bgmEnabled,
    };

    const now = this.ctx.currentTime;
    const bgmTarget = !this.bgmEnabled ? 0 : s.paused ? 0.08 : 0.32;
    this.bgmGain.gain.setTargetAtTime(bgmTarget, now, 0.08);
    this.reconBus.gain.setTargetAtTime(0.9, now, 0.14);
    this.actionBus.gain.setTargetAtTime(s.waveActive ? 0.85 : 0, now, 0.22);
    this.feverBus.gain.setTargetAtTime(s.fever ? 0.72 : 0, now, 0.22);
    this.bossBus.gain.setTargetAtTime(s.bossAlive ? 0.82 : 0, now, 0.18);
  }

  // --- 128 BPM Lookahead Step Sequencer ---
  _schedulerTick() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime;
    if (this.nextStepTime < now - 0.25) {
      this.nextStepTime = now + 0.04;
    }
    while (this.nextStepTime < now + SCHEDULE_AHEAD_SEC) {
      if (this.bgmEnabled) {
        this._scheduleStep(this.currentStep, this.nextStepTime);
      }
      this.nextStepTime += STEP_SEC;
      this.currentStep = (this.currentStep + 1) % 64;
    }
  }

  _scheduleStep(step, t) {
    const bar = Math.floor(step / 16);
    const stepInBar = step % 16;
    const chord = CHORD_BARS[bar];

    // 1. reconBus: deep pulsing 8th sub-bass + moody detuned minor pad (lowpass 520Hz)
    if (stepInBar % 2 === 0) {
      const accent = stepInBar % 4 === 2 ? 0.24 : 0.18;
      this._bgmSubBass(chord.bass, t, STEP_SEC * 1.75, accent, this.reconBus);
    }
    if (stepInBar === 0) {
      this._bgmPad(chord.pad, t, STEP_SEC * 15.6, this.reconBus);
    }

    // 2. actionBus: 4-on-floor kick, noise snare (2 & 4), 7kHz hi-hat, driving 16th cyber-arp
    if (this.musicState.waveActive || this.actionBus.gain.value > 0.01) {
      if (stepInBar % 4 === 0) {
        this._bgmKick(t, this.actionBus);
      }
      if (stepInBar === 4 || stepInBar === 12) {
        this._bgmSnare(t, this.actionBus);
      }
      if (stepInBar % 2 === 1) {
        this._bgmHiHat(t, 0.11, 0.045, this.actionBus);
      } else if (stepInBar % 4 === 2) {
        this._bgmHiHat(t, 0.055, 0.03, this.actionBus);
      }

      const arpNote = chord.arp[ARP_PATTERN[stepInBar]];
      const arpPeak = stepInBar % 4 === 0 ? 0.12 : 0.085;
      this._bgmArp(arpNote, t, STEP_SEC * 0.88, arpPeak, this.actionBus);
    }

    // 3. feverBus: soaring octave lead synth (2.8kHz resonant lowpass)
    if (this.musicState.fever || this.feverBus.gain.value > 0.01) {
      if (LEAD_STEPS.has(stepInBar)) {
        const idx = Math.floor(stepInBar / 2);
        const freq = chord.lead[idx % chord.lead.length];
        const dur = stepInBar === 12 ? STEP_SEC * 2.8 : STEP_SEC * 1.75;
        this._bgmLead(freq, t, dur, this.feverBus);
      }
    }

    // 4. bossBus: urgent brassy sawtooth stab chords + low ominous sub-siren glide
    if (this.musicState.bossAlive || this.bossBus.gain.value > 0.01) {
      if (BOSS_STAB_STEPS.has(stepInBar)) {
        this._bgmBossStab(chord.boss, t, STEP_SEC * 1.4, this.bossBus);
      }
      if (stepInBar === 0) {
        this._bgmBossSiren(chord.bass, t, STEP_SEC * 15.2, this.bossBus);
      }
    }
  }

  _bgmSubBass(freq, t, dur, peak, dest) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(380, t);
    filter.frequency.exponentialRampToValueAtTime(160, t + dur);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _bgmPad(freqs, t, dur, dest) {
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, t);
    filter.Q.value = 1.2;

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.075, t + 0.22);
    gain.gain.setValueAtTime(0.07, t + dur - 0.35);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    filter.connect(gain);
    gain.connect(dest);

    for (const f of freqs) {
      for (const detune of [-7, 7]) {
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(f, t);
        osc.detune.setValueAtTime(detune, t);
        osc.connect(filter);
        osc.start(t);
        osc.stop(t + dur + 0.03);
      }
    }
  }

  _bgmKick(t, dest) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.42, t + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + 0.18);
  }

  _bgmSnare(t, dest) {
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1900, t);
      filter.Q.value = 1.0;
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.22, t + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(dest);
      src.start(t);
      src.stop(t + 0.16);
    }

    const body = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(195, t);
    body.frequency.exponentialRampToValueAtTime(95, t + 0.08);
    bGain.gain.setValueAtTime(0.0001, t);
    bGain.gain.linearRampToValueAtTime(0.16, t + 0.004);
    bGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    body.connect(bGain);
    bGain.connect(dest);
    body.start(t);
    body.stop(t + 0.11);
  }

  _bgmHiHat(t, peak, dur, dest) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7000, t);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(t);
    src.stop(t + dur + 0.02);
  }

  _bgmArp(freq, t, dur, peak, dest) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1800, t);
    filter.frequency.exponentialRampToValueAtTime(520, t + dur);
    filter.Q.value = 2.4;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  _bgmLead(freq, t, dur, dest) {
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2800, t);
    filter.Q.value = 3.2;

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.095, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    filter.connect(gain);
    gain.connect(dest);

    for (const detune of [-6, 6]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      osc.detune.setValueAtTime(detune, t);
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
  }

  _bgmBossStab(freqs, t, dur, dest) {
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(420, t);
    filter.frequency.exponentialRampToValueAtTime(1750, t + 0.025);
    filter.frequency.exponentialRampToValueAtTime(460, t + dur);
    filter.Q.value = 1.8;

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.11, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    filter.connect(gain);
    gain.connect(dest);

    for (const f of freqs) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t);
      osc.connect(filter);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    }
  }

  _bgmBossSiren(baseFreq, t, dur, dest) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(baseFreq * 0.95, t);
    osc.frequency.linearRampToValueAtTime(baseFreq * 1.25, t + dur * 0.5);
    osc.frequency.linearRampToValueAtTime(baseFreq * 0.9, t + dur);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(360, t);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.12, t + 0.15);
    gain.gain.setValueAtTime(0.11, t + dur - 0.25);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.03);
  }

  // --- Shared SFX Primitives (all routed through sfxGain) ---
  tone(freq, endFreq, duration, type = 'sine', gainPeak = 0.08, delay = 0) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  noise(duration, { filterType = 'bandpass', freq = 1200, endFreq = null, q = 1.0, gainPeak = 0.16, delay = 0 } = {}) {
    if (this.muted || !this.ctx || !this.sfxGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, now);
    if (endFreq !== null && endFreq !== freq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    filter.Q.value = q;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    src.start(now);
    src.stop(now + duration + 0.03);
  }

  // --- Gameplay SFX ---
  pickup(comboCount = 1) {
    const base = 480 + Math.min(10, comboCount) * 55;
    this.tone(base, base * 1.35, 0.11, 'triangle', 0.09);
  }

  bank(cars = 1) {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    const count = Math.min(notes.length, Math.max(2, cars));
    for (let i = 0; i < count; i++) {
      this.tone(notes[i], notes[i] * 1.02, 0.14, 'sine', 0.09, i * 0.055);
    }
  }

  blockSurge() {
    this.tone(220, 880, 0.32, 'sawtooth', 0.08, 0);
    this.tone(440, 1320, 0.28, 'triangle', 0.09, 0.06);
  }

  cargoBurst() {
    this.tone(180, 42, 0.35, 'sawtooth', 0.15, 0);
    this.tone(310, 68, 0.24, 'square', 0.08, 0.03);
    this.noise(0.22, { filterType: 'bandpass', freq: 950, endFreq: 240, q: 1.2, gainPeak: 0.16 });
  }

  build() {
    this.tone(320, 640, 0.12, 'triangle', 0.09, 0);
    this.tone(640, 960, 0.12, 'sine', 0.07, 0.06);
  }

  upgrade() {
    this.tone(420, 840, 0.11, 'triangle', 0.08, 0);
    this.tone(630, 1260, 0.15, 'sine', 0.08, 0.07);
  }

  shoot(kind) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = performance.now();
    if (now - this.lastShotAt < 55) return;
    this.lastShotAt = now;
    if (kind === 'railgun') {
      this.railgunBlast();
    } else if (kind === 'tesla') {
      this.tone(1200, 380, 0.09, 'square', 0.045);
      this.noise(0.06, { filterType: 'highpass', freq: 2400, gainPeak: 0.05 });
    } else {
      this.tone(720, 320, 0.07, 'triangle', 0.045);
    }
  }

  hqHit() {
    this.tone(140, 44, 0.34, 'sawtooth', 0.18);
    this.tone(95, 36, 0.38, 'sine', 0.22);
    this.noise(0.28, { filterType: 'lowpass', freq: 900, endFreq: 180, gainPeak: 0.2 });
  }

  waveStart() {
    this.tone(280, 420, 0.18, 'triangle', 0.08, 0);
    this.tone(420, 560, 0.22, 'triangle', 0.08, 0.12);
  }

  thermalPing(on = true) {
    if (on) {
      this.tone(540, 1080, 0.12, 'sine', 0.06, 0);
      this.tone(920, 1280, 0.09, 'triangle', 0.04, 0.04);
    } else {
      this.tone(680, 340, 0.09, 'sine', 0.05, 0);
    }
  }

  uiClick() {
    this.tone(620, 740, 0.045, 'triangle', 0.035, 0);
  }

  // --- Upgraded Layered SFX ---
  bossRoar() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    // Sub drop (95 -> 28Hz, 1.4s)
    this.tone(95, 28, 1.4, 'sine', 0.32, 0);
    // Detuned brass growl
    this.tone(73.42, 48, 1.15, 'sawtooth', 0.13, 0.02);
    this.tone(75.2, 49.5, 1.15, 'sawtooth', 0.13, 0.02);
    // Bandpass noise roar tail
    this.noise(1.35, { filterType: 'bandpass', freq: 440, endFreq: 150, q: 1.8, gainPeak: 0.26, delay: 0.03 });
  }

  milestoneFanfare(tier = 1) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const notes =
      tier >= 2
        ? [587.33, 698.46, 880.0, 1046.5, 1174.66, 1396.91]
        : [587.33, 698.46, 880.0, 1174.66];
    notes.forEach((n, idx) => {
      this.tone(n, n * 1.01, 0.18, 'triangle', 0.09, idx * 0.06);
      if (tier >= 2 && idx >= 3) {
        this.tone(n * 2, n * 2, 0.16, 'sine', 0.045, idx * 0.06 + 0.02);
      }
    });
  }

  encircleBoom(buildingCount = 1) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const n = Math.min(5, Math.max(1, buildingCount));
    // Sub thump
    this.tone(145, 40, 0.28, 'sine', 0.24, 0);
    // Rising electric sweep scaled by buildingCount
    this.tone(240, 720 + n * 170, 0.32, 'sawtooth', 0.085, 0.01);
    this.tone(360, 1080 + n * 180, 0.28, 'triangle', 0.09, 0.04);
    // Chime sparkle
    const chimes = n >= 2 ? [880, 1174.66, 1567.98] : [880, 1318.51];
    chimes.forEach((freq, idx) => {
      this.tone(freq, freq * 1.02, 0.22, 'sine', 0.075, 0.06 + idx * 0.045);
    });
  }

  railgunBlast() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = performance.now();
    if (now - this.lastRailgunAt < 70) return;
    this.lastRailgunAt = now;
    // Crisp highpass noise crack
    this.noise(0.09, { filterType: 'highpass', freq: 2400, gainPeak: 0.22 });
    // 1600 -> 140Hz saw zap
    this.tone(1600, 140, 0.14, 'sawtooth', 0.12, 0);
    // 180 -> 48Hz sub recoil
    this.tone(180, 48, 0.16, 'sine', 0.2, 0);
  }

  monsterDeath(isBoss = false) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    if (isBoss) {
      // 1.1s layered sub detonation + noise boom + victory glint
      this.tone(115, 24, 1.1, 'sine', 0.34, 0);
      this.tone(165, 36, 0.75, 'sawtooth', 0.14, 0.02);
      this.noise(1.05, { filterType: 'lowpass', freq: 950, endFreq: 110, gainPeak: 0.28, delay: 0.01 });
      [880, 1174.66, 1567.98].forEach((f, idx) => {
        this.tone(f, f * 1.02, 0.26, 'triangle', 0.08, 0.22 + idx * 0.07);
      });
    } else {
      this.noise(0.16, { filterType: 'bandpass', freq: 920, endFreq: 260, q: 1.1, gainPeak: 0.14 });
      this.tone(160, 44, 0.18, 'sine', 0.16, 0);
    }
  }

  evacTick(pitch = 0) {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const p = Math.max(0, Math.min(1, pitch));
    const f = 520 + p * 520;
    this.tone(f, f * 1.16, 0.055, 'triangle', 0.065, 0);
  }

  dangerPulse() {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    this.tone(92, 58, 0.12, 'sine', 0.2, 0);
    this.tone(92, 58, 0.14, 'sine', 0.16, 0.18);
  }
}

export const sfx = new CyberSfx();
