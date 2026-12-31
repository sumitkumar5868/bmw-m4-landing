/*
 * Showroom audio, built with the Web Audio API.
 * No audio files are needed: the engine and UI sounds are synthesised in the browser.
 */

function makeDistortionCurve(amount) {
  const samples = 512;
  const curve = new Float32Array(samples);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function makeNoiseBuffer(ctx, seconds = 1.6) {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    last = (last + 0.04 * white) / 1.04; // slightly brown noise for a fuller exhaust body
    data[i] = white * 0.65 + last * 3.2;
  }
  return buffer;
}

export function createShowroomAudio() {
  const AudioCtor = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  let master = null;
  let analyser = null;
  let analysisBuffer = null;
  let enabled = false;
  let engineNodes = null;
  let noiseBuffer = null;
  let engineSequence = 0;

  function ensureContext() {
    if (!AudioCtor) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtor();
        master = ctx.createGain();
        master.gain.value = 0.55;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = -16;
        compressor.knee.value = 18;
        compressor.ratio.value = 5;
        compressor.attack.value = 0.004;
        compressor.release.value = 0.18;

        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        analysisBuffer = new Float32Array(analyser.fftSize);

        master.connect(compressor);
        compressor.connect(analyser);
        analyser.connect(ctx.destination);
        noiseBuffer = makeNoiseBuffer(ctx);
      } catch (error) {
        console.warn('Showroom audio could not start.', error);
        ctx = null;
        return null;
      }
    }
    return ctx;
  }

  async function enable() {
    const context = ensureContext();
    if (!context) return false;
    try {
      if (context.state === 'suspended') await context.resume();
    } catch {
      return false;
    }
    enabled = true;
    return true;
  }

  function disable() {
    enabled = false;
    stopEngine();
    if (ctx && ctx.state === 'running') {
      ctx.suspend().catch(() => {});
    }
  }

  function connectTickNoise(start, strength) {
    if (!noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1700;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.07 * strength, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.03);
    src.connect(hp);
    hp.connect(gain);
    gain.connect(master);
    src.start(start, Math.random());
    src.stop(start + 0.05);
  }

  function playTick(strength = 1) {
    if (!enabled || !ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.005;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1100, t);
    osc.frequency.exponentialRampToValueAtTime(310, t + 0.05);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.15 * strength, t + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.065);
    osc.connect(gain);
    gain.connect(master);
    osc.start(t);
    osc.stop(t + 0.08);
    connectTickNoise(t, strength);
  }

  function schedulePop(start) {
    if (!noiseBuffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 190 + Math.random() * 120;
    bp.Q.value = 0.8;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(0.3, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.085);
    src.connect(bp);
    bp.connect(gain);
    gain.connect(master);
    src.start(start, Math.random() * 0.8);
    src.stop(start + 0.11);
    return src;
  }

  /*
   * profile(t) returns { rpm, load, starter } for time t in seconds.
   * load is 0..1 (throttle / engine load) and starter is 0..1.
   */
  function startEngine(mode, profile, duration) {
    if (!enabled || !ctx || ctx.state !== 'running') return false;
    stopEngine();

    const seq = ++engineSequence;
    const now = ctx.currentTime + 0.03;
    const end = now + duration;
    const sources = [];

    const out = ctx.createGain();
    out.gain.value = 0.0001;
    out.connect(master);

    const pre = ctx.createGain();
    pre.gain.value = 0.34;
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDistortionCurve(24);
    shaper.oversample = '2x';
    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.value = 320;
    lowpass.Q.value = 1.25;
    pre.connect(shaper);
    shaper.connect(lowpass);
    lowpass.connect(out);

    const addOsc = (type, gainValue, target, detune = 0) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.detune.value = detune;
      const gain = ctx.createGain();
      gain.gain.value = gainValue;
      osc.connect(gain);
      gain.connect(target);
      osc.start(now);
      osc.stop(end + 0.16);
      sources.push(osc);
      return osc;
    };

    const bass = addOsc('sine', 0.5, out);
    const main = addOsc('sawtooth', 0.34, pre);
    const growl = addOsc('sawtooth', 0.2, pre, 9);
    const upper = addOsc('square', 0.09, pre, -6);
    const rasp = addOsc('sawtooth', 0.05, pre, 5);
    const turbo = ctx.createOscillator();
    turbo.type = 'sine';
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0.012;
    turbo.connect(turboGain);
    turboGain.connect(out);
    turbo.start(now);
    turbo.stop(end + 0.16);
    sources.push(turbo);

    // Exhaust noise
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const noiseFilter = ctx.createBiquadFilter();
    noiseFilter.type = 'bandpass';
    noiseFilter.frequency.value = 320;
    noiseFilter.Q.value = 0.7;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.02;
    noise.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(now);
    noise.stop(end + 0.16);
    sources.push(noise);

    // Starter motor (only when starting from rest)
    let starterGain = null;
    if (mode === 'start') {
      const starter = ctx.createOscillator();
      starter.type = 'sawtooth';
      const starterWhine = ctx.createOscillator();
      starterWhine.type = 'triangle';
      const starterFilter = ctx.createBiquadFilter();
      starterFilter.type = 'bandpass';
      starterFilter.frequency.value = 720;
      starterFilter.Q.value = 1.1;
      starterGain = ctx.createGain();
      starterGain.gain.value = 0.0001;
      const whineGain = ctx.createGain();
      whineGain.gain.value = 0.22;
      starter.connect(starterFilter);
      starterWhine.connect(whineGain);
      whineGain.connect(starterFilter);
      starterFilter.connect(starterGain);
      starterGain.connect(master);
      starter.frequency.setValueAtTime(96, now);
      starter.frequency.linearRampToValueAtTime(132, now + 0.74);
      starterWhine.frequency.setValueAtTime(540, now);
      starterWhine.frequency.linearRampToValueAtTime(660, now + 0.74);
      starter.start(now);
      starterWhine.start(now);
      starter.stop(now + 0.92);
      starterWhine.stop(now + 0.92);
      sources.push(starter, starterWhine);
    }

    const step = 0.025;
    const steps = Math.ceil((duration + 0.12) / step);
    const smooth = (a, b, x) => {
      const p = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return p * p * (3 - 2 * p);
    };

    for (let i = 0; i <= steps; i++) {
      const t = Math.min(duration + 0.12, i * step);
      const at = now + t;
      const state = profile(t);
      const firing = Math.max(17, state.rpm / 60 * 3); // four-stroke inline-six: 3 firings per revolution
      const load = Math.max(0, Math.min(1, state.load || 0));
      const starter = mode === 'start' ? Math.max(0, Math.min(1, state.starter || 0)) : 0;

      bass.frequency.setValueAtTime(firing * 0.5, at);
      main.frequency.setValueAtTime(firing, at);
      growl.frequency.setValueAtTime(firing * 1.5, at);
      upper.frequency.setValueAtTime(firing * 2.01, at);
      rasp.frequency.setValueAtTime(firing * 3.02, at);
      turbo.frequency.setValueAtTime(900 + state.rpm * 0.42, at);

      lowpass.frequency.setValueAtTime(240 + state.rpm * 0.26 + load * 380, at);
      noiseFilter.frequency.setValueAtTime(280 + state.rpm * 0.07, at);
      noiseGain.gain.setValueAtTime(0.025 + load * 0.2, at);
      turboGain.gain.setValueAtTime(0.0001 + load * load * 0.022 * (0.5 + 0.5 * Math.sin(t * 34)), at);

      const fadeIn = mode === 'start' ? smooth(0.68, 0.82, t) : smooth(0, 0.09, t);
      const fadeOut = 1 - smooth(duration - 0.42, duration, t);
      const engineLevel = fadeIn * fadeOut * (0.2 + load * 0.8);
      out.gain.setValueAtTime(Math.max(0.0001, engineLevel * 0.62), at);

      if (starterGain) {
        const startFade = smooth(0.01, 0.08, t) * (1 - smooth(0.74, 0.86, t));
        const pulse = 0.58 + 0.42 * Math.sin(t * Math.PI * 2 * 9.5);
        starterGain.gain.setValueAtTime(Math.max(0.0001, starter * startFade * pulse * 0.24), at);
      }
    }

    // Subtle exhaust pops on the overrun after the rev.
    const popTimes = mode === 'start' ? [2.16, 2.38, 2.64] : [1.0, 1.22, 1.46];
    for (const t of popTimes) {
      const pop = schedulePop(now + t);
      if (pop) sources.push(pop);
    }

    const timeoutId = window.setTimeout(() => {
      if (seq !== engineSequence) return;
      engineNodes = null;
      try {
        out.disconnect();
      } catch {
        /* ignore */
      }
    }, (duration + 0.35) * 1000);

    engineNodes = { seq, out, sources, timeoutId };
    return true;
  }

  function stopEngine() {
    engineSequence++;
    if (!engineNodes) return;
    const { out, sources, timeoutId } = engineNodes;
    window.clearTimeout(timeoutId);
    engineNodes = null;
    if (ctx) {
      try {
        const now = ctx.currentTime;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0.0001, now, 0.015);
      } catch {
        /* ignore */
      }
    }
    for (const src of sources) {
      try {
        src.stop(ctx ? ctx.currentTime + 0.08 : 0);
      } catch {
        /* already stopped */
      }
    }
  }

  function getLevel() {
    if (!analyser || !ctx || ctx.state !== 'running') return 0;
    analyser.getFloatTimeDomainData(analysisBuffer);
    let sum = 0;
    for (let i = 0; i < analysisBuffer.length; i++) sum += analysisBuffer[i] * analysisBuffer[i];
    return Math.sqrt(sum / analysisBuffer.length);
  }

  return {
    enable,
    disable,
    playTick,
    startEngine,
    stopEngine,
    getLevel,
    getState: () => ({
      enabled,
      context: ctx ? ctx.state : 'none',
      enginePlaying: Boolean(engineNodes),
      level: getLevel()
    }),
    isEnabled: () => enabled
  };
}
