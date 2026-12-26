// GRAVEL LINE - Procedural Web Audio Synthesizer (Engine, Tire/Surface, 150-165 BPM Stage BGM, Co-Driver)
// Spec Sections 8, 10, 11

window.GRAVEL_AUDIO = (() => {
  let ctx = null;
  let masterGain = null;
  let sfxGain = null;
  let bgmGain = null;
  let engOsc1 = null, engOsc2 = null, engSub = null, engFilter = null, engGain = null;
  let tireNoiseNode = null, tireFilter = null, tireGain = null;
  let noiseBuf = null;
  let running = false;
  let bgmTimer = null;
  let bgmStep = 0;
  let currentTheme = 0;
  let isMuted = false;

  const volumes = { bgm: 0.42, sfx: 0.72, voice: 0.85 };

  // 4 Original Upbeat 90s Arcade Rally Themes (150-165 BPM, MIDI note patterns)
  const BGM_THEMES = [
    { // Stage 1: Canyon - Sunny 156 BPM Sega-style rock fusion (D major / B minor)
      bpm: 156,
      bass: [38,38,45,38, 43,43,45,47, 45,45,43,40, 38,40,42,45],
      lead: [62,0,66,69, 71,0,69,66, 67,0,66,62, 64,0,69,0, 74,0,73,71, 69,0,66,62, 67,69,71,74, 73,0,69,0]
    },
    { // Stage 2: Harbor - Sleek 150 BPM night-jazz/euro fusion (A minor)
      bpm: 150,
      bass: [33,33,40,33, 36,36,40,36, 38,38,45,38, 40,40,43,38],
      lead: [69,0,72,76, 74,0,72,69, 67,0,69,72, 71,0,67,0, 69,72,76,79, 76,0,74,72, 74,0,72,69, 67,0,64,0]
    },
    { // Stage 3: Birch Snow - Crisp 160 BPM alpine synth anthem (F major)
      bpm: 160,
      bass: [41,41,48,41, 43,43,50,43, 45,45,52,45, 46,46,48,45],
      lead: [65,0,69,72, 77,0,76,72, 74,0,72,69, 67,0,72,0, 77,0,79,77, 74,0,72,69, 70,72,74,77, 76,0,72,0]
    },
    { // Final Stage: Volcano - Intense 166 BPM climax overdrive (E minor)
      bpm: 166,
      bass: [40,40,40,47, 43,43,47,43, 45,45,43,42, 40,43,47,45],
      lead: [64,67,71,76, 74,71,67,71, 72,0,71,67, 69,0,71,0, 76,76,79,76, 74,71,74,76, 79,78,76,74, 71,0,64,0]
    }
  ];

  function midiToHz(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  function ensureContext() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    try {
      ctx = new AC();
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.85;
      masterGain.connect(ctx.destination);

      sfxGain = ctx.createGain();
      sfxGain.gain.value = volumes.sfx;
      sfxGain.connect(masterGain);

      bgmGain = ctx.createGain();
      bgmGain.gain.value = volumes.bgm;
      bgmGain.connect(masterGain);

      // Shared white noise buffer (2 seconds)
      noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

      // Continuous Engine Synth
      engFilter = ctx.createBiquadFilter();
      engFilter.type = 'lowpass';
      engFilter.frequency.value = 420;
      engFilter.Q.value = 2.4;

      engGain = ctx.createGain();
      engGain.gain.value = 0.0001;
      engFilter.connect(engGain);
      engGain.connect(sfxGain);

      engOsc1 = ctx.createOscillator();
      engOsc1.type = 'sawtooth';
      engOsc1.frequency.value = 80;
      engOsc1.connect(engFilter);

      engOsc2 = ctx.createOscillator();
      engOsc2.type = 'triangle';
      engOsc2.frequency.value = 160;
      engOsc2.connect(engFilter);

      engSub = ctx.createOscillator();
      engSub.type = 'square';
      engSub.frequency.value = 40;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.25;
      engSub.connect(subGain);
      subGain.connect(engFilter);

      engOsc1.start();
      engOsc2.start();
      engSub.start();

      // Continuous Surface/Tire Scrub Noise
      tireNoiseNode = ctx.createBufferSource();
      tireNoiseNode.buffer = noiseBuf;
      tireNoiseNode.loop = true;
      tireFilter = ctx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.value = 900;
      tireFilter.Q.value = 1.4;
      tireGain = ctx.createGain();
      tireGain.gain.value = 0.0001;
      tireNoiseNode.connect(tireFilter);
      tireFilter.connect(tireGain);
      tireGain.connect(sfxGain);
      tireNoiseNode.start();

      running = true;
      return true;
    } catch (_) {
      return false;
    }
  }

  function updateVolumes(v) {
    if (v.bgm !== undefined) volumes.bgm = v.bgm;
    if (v.sfx !== undefined) volumes.sfx = v.sfx;
    if (v.voice !== undefined) volumes.voice = v.voice;
    if (bgmGain) bgmGain.gain.setTargetAtTime(isMuted ? 0 : volumes.bgm, ctx.currentTime, 0.05);
    if (sfxGain) sfxGain.gain.setTargetAtTime(isMuted ? 0 : volumes.sfx, ctx.currentTime, 0.05);
  }

  function setMuted(m) {
    isMuted = m;
    if (!ctx) return;
    bgmGain.gain.setTargetAtTime(isMuted ? 0 : volumes.bgm, ctx.currentTime, 0.04);
    sfxGain.gain.setTargetAtTime(isMuted ? 0 : volumes.sfx, ctx.currentTime, 0.04);
  }

  // Update engine & tire audio continuously from car telemetry
  function updateCarSound(car, active) {
    if (!running || !ctx) return;
    const now = ctx.currentTime;
    if (!active || !car) {
      engGain.gain.setTargetAtTime(0.0001, now, 0.08);
      tireGain.gain.setTargetAtTime(0.0001, now, 0.08);
      return;
    }

    const baseHz = (car.vehicle && car.vehicle.enginePitchBase) || 78;
    const rpmNorm = Math.max(0, (car.rpm - 1200) / 7000);
    const freq = baseHz * (0.65 + rpmNorm * 2.55);
    const load = 0.35 + car.throttle * 0.65;

    engOsc1.frequency.setTargetAtTime(freq, now, 0.03);
    engOsc2.frequency.setTargetAtTime(freq * (car.vehicle.engineType === 'v6' ? 1.5 : 2.01), now, 0.03);
    engSub.frequency.setTargetAtTime(freq * 0.5, now, 0.03);
    engFilter.frequency.setTargetAtTime(240 + rpmNorm * 1450 * load, now, 0.04);
    engGain.gain.setTargetAtTime(0.09 + load * 0.11, now, 0.04);

    // Surface & tire scrub audio
    const surf = window.GRAVEL_DATA.SURFACES[car.surface];
    const slipIntensity = car.grounded ? Math.min(1, (Math.max(0, car.slipAngleDeg - 6) / 30) * Math.min(1, car.speed / 12)) : 0;
    const rollNoise = car.grounded ? Math.min(1, car.speed / 45) * (surf.soundType === 'gravel' || surf.soundType === 'mud' ? 0.42 : 0.14) : 0;
    const totalTire = Math.min(1, slipIntensity * 0.85 + rollNoise);

    let filterHz = 950, qVal = 1.6;
    if (surf.soundType === 'asphalt') { filterHz = 1850 + slipIntensity * 500; qVal = 4.2; } // Tire screech!
    else if (surf.soundType === 'wet') { filterHz = 2400; qVal = 0.9; } // Water spray hiss
    else if (surf.soundType === 'gravel') { filterHz = 680 + car.speed * 8; qVal = 0.8; } // Gravel crunch
    else if (surf.soundType === 'mud') { filterHz = 420; qVal = 1.1; } // Squelchy mud
    else if (surf.soundType === 'snow') { filterHz = 1200; qVal = 0.7; } // Soft snow swoosh
    else if (surf.soundType === 'ice') { filterHz = 3100; qVal = 3.0; } // Shimmering ice scrape

    tireFilter.frequency.setTargetAtTime(filterHz, now, 0.05);
    tireFilter.Q.setTargetAtTime(qVal, now, 0.05);
    tireGain.gain.setTargetAtTime(totalTire * 0.24, now, 0.05);
  }

  // One-shot Arcade SFX
  function playTone(freq, dur, type = 'square', vol = 0.16, slideTo = null) {
    if (!ensureContext() || isMuted) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);
    osc.connect(g);
    g.connect(sfxGain);
    osc.start(now);
    osc.stop(now + dur + 0.01);
  }

  function playNoiseBurst(dur, filterHz, vol = 0.25) {
    if (!ensureContext() || isMuted || !noiseBuf) return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(filterHz, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0008, now + dur);
    src.connect(flt);
    flt.connect(g);
    g.connect(sfxGain);
    src.start(now);
    src.stop(now + dur + 0.02);
  }

  const sfx = {
    click() { playTone(680, 0.055, 'triangle', 0.14, 920); },
    countdown(go) {
      if (go) { playTone(880, 0.36, 'sawtooth', 0.22); playTone(1320, 0.36, 'triangle', 0.18); }
      else { playTone(440, 0.16, 'square', 0.16); }
    },
    checkpoint() {
      playTone(587, 0.10, 'triangle', 0.20);
      setTimeout(() => playTone(740, 0.10, 'triangle', 0.20), 85);
      setTimeout(() => playTone(880, 0.12, 'triangle', 0.22), 170);
      setTimeout(() => playTone(1175, 0.28, 'sawtooth', 0.18), 255);
    },
    finish() {
      const notes = [523, 659, 784, 1046, 1318];
      notes.forEach((hz, i) => setTimeout(() => playTone(hz, 0.26, 'sawtooth', 0.16), i * 90));
    },
    lowTime() { playTone(980, 0.09, 'square', 0.16, 760); },
    wallHit(intensity, headOn) {
      playNoiseBurst(headOn ? 0.28 : 0.15, headOn ? 650 : 1200, 0.15 + intensity * 0.28);
      playTone(headOn ? 110 : 180, 0.16, 'sawtooth', 0.18 * intensity, 45);
    },
    land(intensity) {
      playNoiseBurst(0.18, 360, 0.14 + intensity * 0.20);
      playTone(95, 0.14, 'sine', 0.22 * intensity, 38);
    },
    coDriverCue() { playTone(1120, 0.06, 'sine', 0.10, 1400); }
  };

  // Procedural 150-166 BPM 90s Arcade Rally BGM Sequencer
  function startBGM(themeIdx = 0) {
    stopBGM();
    if (!ensureContext()) return;
    currentTheme = themeIdx % BGM_THEMES.length;
    const theme = BGM_THEMES[currentTheme];
    bgmStep = 0;
    const stepMs = (60 / theme.bpm / 4) * 1000; // 16th-note pulse

    bgmTimer = setInterval(() => {
      if (!ctx || isMuted || volumes.bgm <= 0.01) return;
      const now = ctx.currentTime;
      const s = bgmStep;

      // Kick drum on 4-on-the-floor + syncopation
      if (s % 4 === 0 || s % 16 === 14) {
        const kOsc = ctx.createOscillator();
        const kG = ctx.createGain();
        kOsc.type = 'sine';
        kOsc.frequency.setValueAtTime(145, now);
        kOsc.frequency.exponentialRampToValueAtTime(42, now + 0.09);
        kG.gain.setValueAtTime(0.32, now);
        kG.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        kOsc.connect(kG); kG.connect(bgmGain);
        kOsc.start(now); kOsc.stop(now + 0.12);
      }
      // Snare on beats 2 & 4
      if (s % 8 === 4 && noiseBuf) {
        const nSrc = ctx.createBufferSource();
        nSrc.buffer = noiseBuf;
        const flt = ctx.createBiquadFilter();
        flt.type = 'highpass'; flt.frequency.value = 1100;
        const nG = ctx.createGain();
        nG.gain.setValueAtTime(0.16, now);
        nG.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        nSrc.connect(flt); flt.connect(nG); nG.connect(bgmGain);
        nSrc.start(now); nSrc.stop(now + 0.1);
      }
      // Crisp 16th hi-hat
      if (s % 2 === 1 && noiseBuf) {
        const hSrc = ctx.createBufferSource();
        hSrc.buffer = noiseBuf;
        const flt = ctx.createBiquadFilter();
        flt.type = 'highpass'; flt.frequency.value = 5500;
        const hG = ctx.createGain();
        hG.gain.setValueAtTime(0.05, now);
        hG.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
        hSrc.connect(flt); flt.connect(hG); hG.connect(bgmGain);
        hSrc.start(now); hSrc.stop(now + 0.04);
      }

      // Driving 8th-note slap/synth bass
      if (s % 2 === 0) {
        const bNote = theme.bass[(s >> 1) % theme.bass.length];
        if (bNote > 0) {
          const bOsc = ctx.createOscillator();
          const bFlt = ctx.createBiquadFilter();
          const bG = ctx.createGain();
          bOsc.type = 'sawtooth';
          bOsc.frequency.setValueAtTime(midiToHz(bNote), now);
          bFlt.type = 'lowpass'; bFlt.frequency.setValueAtTime(720, now);
          bG.gain.setValueAtTime(0.16, now);
          bG.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
          bOsc.connect(bFlt); bFlt.connect(bG); bG.connect(bgmGain);
          bOsc.start(now); bOsc.stop(now + 0.15);
        }
      }

      // Bright 90s brass/lead synth melody
      const lNote = theme.lead[s % theme.lead.length];
      if (lNote > 0) {
        const lOsc = ctx.createOscillator();
        const lFlt = ctx.createBiquadFilter();
        const lG = ctx.createGain();
        lOsc.type = 'sawtooth';
        lOsc.frequency.setValueAtTime(midiToHz(lNote), now);
        lFlt.type = 'lowpass';
        lFlt.frequency.setValueAtTime(2200, now);
        lFlt.frequency.exponentialRampToValueAtTime(900, now + 0.16);
        lG.gain.setValueAtTime(0.095, now);
        lG.gain.exponentialRampToValueAtTime(0.001, now + 0.17);
        lOsc.connect(lFlt); lFlt.connect(lG); lG.connect(bgmGain);
        lOsc.start(now); lOsc.stop(now + 0.18);
      }

      bgmStep = (bgmStep + 1) % 64;
    }, stepMs);
  }

  function stopBGM() {
    if (bgmTimer) {
      clearInterval(bgmTimer);
      bgmTimer = null;
    }
  }

  // Co-Driver Japanese Speech Callout + Radio Cue
  function speakCoDriver(text) {
    sfx.coDriverCue();
    if (isMuted || volumes.voice <= 0.05) return;
    if (!('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'ja-JP';
      u.rate = 1.28;
      u.pitch = 1.05;
      u.volume = Math.min(1, volumes.voice);
      window.speechSynthesis.speak(u);
    } catch (_) {}
  }

  return {
    ensureContext,
    updateVolumes,
    setMuted,
    isMuted: () => isMuted,
    getVolumes: () => ({ ...volumes }),
    updateCarSound,
    sfx,
    startBGM,
    stopBGM,
    speakCoDriver
  };
})();
