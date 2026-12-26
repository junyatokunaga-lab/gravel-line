// GRAVEL LINE - Main Game Controller, Input/Gamepad, HUD/Minimap/Cockpit Canvas & Flow
// Spec Sections 1-14

(() => {
  const D = window.GRAVEL_DATA;
  const T = window.GRAVEL_TRACK;
  const P = window.GRAVEL_PHYSICS;
  const A = window.GRAVEL_AUDIO;

  const glCanvas = document.getElementById('gl-canvas');
  const hudCanvas = document.getElementById('hud-canvas');
  const hudCtx = hudCanvas.getContext('2d');
  const speedFxEl = document.getElementById('speed-fx');

  let renderer;
  try {
    renderer = window.GRAVEL_RENDERER.createRenderer(glCanvas);
  } catch (err) {
    document.body.innerHTML = `<div style="padding:32px;color:#fff;font-family:sans-serif;"><h2>WebGL Error</h2><p>${err.message}</p></div>`;
    return;
  }

  // ==================== PERSISTENT SETTINGS & RANKINGS ====================
  const STORAGE_SETTINGS = 'gravel_line_settings_v1';
  const STORAGE_RANKINGS = 'gravel_line_rankings_v1';

  const settings = {
    steerAssist: 'low',
    autoBrake: false,
    relaxTime: false,
    cameraShake: true,
    motionBlur: true,
    deadzone: 0.08,
    keys: { ...D.DEFAULT_KEYS }
  };
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || 'null');
    if (saved) Object.assign(settings, saved, { keys: { ...D.DEFAULT_KEYS, ...(saved.keys || {}) } });
  } catch (_) {}

  function saveSettings() {
    try { localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings)); } catch (_) {}
  }

  function isAssistedRun() {
    return settings.steerAssist === 'high' || settings.autoBrake || settings.relaxTime;
  }

  function loadRankings() {
    try {
      const r = JSON.parse(localStorage.getItem(STORAGE_RANKINGS) || 'null');
      if (r && r.standard && r.assisted) return r;
    } catch (_) {}
    // Seed a few realistic arcade target benchmarks
    return {
      standard: [
        { name: 'RALLY-K', mode: 'ARCADE', stage: 'ALL', vehicle: 'コメット R4', time: 238.45, rank: 1 },
        { name: 'DRIFT96', mode: 'TIME ATTACK', stage: '赤土の峡谷', vehicle: 'リンクス Evo', time: 76.20, rank: 1 },
        { name: 'HARBOR', mode: 'TIME ATTACK', stage: '霧の港町', vehicle: 'ファルケ 16', time: 74.85, rank: 1 }
      ],
      assisted: []
    };
  }
  function saveRankings(r) {
    try { localStorage.setItem(STORAGE_RANKINGS, JSON.stringify(r)); } catch (_) {}
  }

  // ==================== GAME STATE ====================
  const state = {
    screen: 'title', // title | mode | car | racing | paused | continue | result | rankings
    prevScreenBeforeOptions: 'title',
    mode: 'arcade', // arcade | timeattack | practice | versus
    difficulty: 'normal',
    selectedStageIdx: 0,
    practiceSector: 0,
    selectedCarId: 'comet_r4',
    tireId: 'gravel',
    suspId: 'medium',
    gearId: 'standard',
    transmission: 'AT',

    // Arcade Campaign progression
    arcadeStageIdx: 0,
    arcadeTotalTime: 0,
    arcadeRankSum: 0,
    arcadeStagesCompleted: 0,

    // Live Race state
    track: null,
    cars: [],
    player1: null,
    player2: null,
    ghostSystem: null,
    coDriver: null,
    racePhase: 'countdown', // countdown | running | coasting | finished
    countdownTimer: 3.2,
    lastCountdownInt: 4,
    elapsed: 0,
    timeLeft: 60.0,
    lastLowTimeBeep: 11,
    coastTimer: 0,
    continueCountdown: 9,
    continueTimerId: null,
    bannerTimer: 0,
    splitText: '',
    splitGood: true,
    splitTimer: 0,
    activeNote: null,
    surfaceAlert: null,
    surfaceAlertTimer: 0,
    currentRank: 15,
    attractTime: 0
  };

  // ==================== INPUT MANAGER (Keyboard + Gamepad + Touch + L/R Double-Tap Drift) ====================
  const keysDown = new Set();
  const touchState = { left: false, right: false, gas: false, brk: false };
  let remapAction = null;
  let p1ShiftUpQueued = false, p1ShiftDownQueued = false;
  let p2ShiftUpQueued = false, p2ShiftDownQueued = false;
  let prevGpButtons = {};

  function createDoubleTapDrift() {
    return {
      lastTapDir: 0,
      lastDownTime: 0,
      lastUpTime: 0,
      prevDir: 0,
      activeDir: 0,
      kickUntil: 0,
      releaseGraceUntil: 0
    };
  }
  const p1Drift = createDoubleTapDrift();
  const p2Drift = createDoubleTapDrift();

  function resetDoubleTapDrift(dtState) {
    dtState.lastTapDir = 0;
    dtState.lastDownTime = 0;
    dtState.lastUpTime = 0;
    dtState.prevDir = 0;
    dtState.activeDir = 0;
    dtState.kickUntil = 0;
    dtState.releaseGraceUntil = 0;
  }

  // Event-driven tap detector (zero missed taps between frames!)
  function registerSteerTapDown(dtState, dir, nowMs) {
    if (dir === 0) return;
    const sinceDown = nowMs - dtState.lastDownTime;
    const sinceUp = nowMs - dtState.lastUpTime;
    const wasQuickTap = dtState.lastUpTime >= dtState.lastDownTime && (dtState.lastUpTime - dtState.lastDownTime) <= 380;
    const isDoubleTap = dir === dtState.lastTapDir && (
      sinceDown <= 420 || (wasQuickTap && sinceUp <= 320)
    );
    if (isDoubleTap) {
      dtState.activeDir = dir;
      dtState.kickUntil = nowMs + 260;
      dtState.releaseGraceUntil = nowMs + 340;
      dtState.lastDownTime = 0;
      dtState.lastUpTime = 0;
    } else {
      dtState.lastTapDir = dir;
      dtState.lastDownTime = nowMs;
    }
  }

  function registerSteerTapUp(dtState, dir, nowMs) {
    if (dir === dtState.lastTapDir) {
      dtState.lastUpTime = nowMs;
    }
  }

  function updateDoubleTapDrift(dtState, steerVal, nowMs, isGamepad = false) {
    const dir = steerVal < -0.45 ? -1 : (steerVal > 0.45 ? 1 : 0);

    // Gamepad analog stick edge detection (keyboard & touch fire directly via events)
    if (isGamepad) {
      if (dir !== 0 && dir !== dtState.prevDir) registerSteerTapDown(dtState, dir, nowMs);
      else if (dir === 0 && dtState.prevDir !== 0) registerSteerTapUp(dtState, dtState.prevDir, nowMs);
    }

    if (dtState.activeDir !== 0) {
      if (dir === dtState.activeDir) {
        dtState.releaseGraceUntil = nowMs + 200;
      } else if (dir === -dtState.activeDir) {
        if (nowMs >= dtState.kickUntil) dtState.activeDir = 0;
      } else if (nowMs > dtState.releaseGraceUntil) {
        dtState.activeDir = 0;
      }
    }

    dtState.prevDir = dir;
    return {
      driftKick: nowMs < dtState.kickUntil,
      driftHold: dtState.activeDir !== 0
    };
  }

  function getKeySteerDir(code, isP2) {
    if (isP2) {
      if (code === D.P2_KEYS.left) return -1;
      if (code === D.P2_KEYS.right) return 1;
      return 0;
    }
    const allowWASD = state.mode !== 'versus';
    if (code === settings.keys.left || (allowWASD && code === 'KeyA')) return -1;
    if (code === settings.keys.right || (allowWASD && code === 'KeyD')) return 1;
    return 0;
  }

  window.addEventListener('keydown', (e) => {
    if (remapAction) {
      e.preventDefault();
      settings.keys[remapAction] = e.code;
      remapAction = null;
      saveSettings();
      renderKeymapUI();
      A.sfx.click();
      return;
    }

    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
      if (state.screen === 'racing') e.preventDefault();
    }
    const wasDown = keysDown.has(e.code);
    keysDown.add(e.code);

    if (!wasDown) {
      if (e.code === settings.keys.pause) {
        if (state.screen === 'racing') openOptions(true);
        else if (state.screen === 'paused') closeOptions();
      } else if (state.screen === 'racing') {
        const nowMs = performance.now();
        const p1Dir = getKeySteerDir(e.code, false);
        if (p1Dir !== 0) registerSteerTapDown(p1Drift, p1Dir, nowMs);
        if (state.player2) {
          const p2Dir = getKeySteerDir(e.code, true);
          if (p2Dir !== 0) registerSteerTapDown(p2Drift, p2Dir, nowMs);
        }

        if (e.code === settings.keys.camera) cycleCamera(state.player1);
        else if (e.code === D.P2_KEYS.camera && state.player2) cycleCamera(state.player2);
        else if (e.code === settings.keys.shiftUp) p1ShiftUpQueued = true;
        else if (e.code === settings.keys.shiftDown) p1ShiftDownQueued = true;
        else if (e.code === D.P2_KEYS.shiftUp) p2ShiftUpQueued = true;
        else if (e.code === D.P2_KEYS.shiftDown) p2ShiftDownQueued = true;
        else if (e.code === 'KeyM') toggleMute();
        else if (e.code === 'KeyR' && (state.mode === 'practice' || state.mode === 'timeattack')) {
          startRaceStage(state.selectedStageIdx);
        }
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (keysDown.has(e.code) && state.screen === 'racing') {
      const nowMs = performance.now();
      const p1Dir = getKeySteerDir(e.code, false);
      if (p1Dir !== 0) registerSteerTapUp(p1Drift, p1Dir, nowMs);
      if (state.player2) {
        const p2Dir = getKeySteerDir(e.code, true);
        if (p2Dir !== 0) registerSteerTapUp(p2Drift, p2Dir, nowMs);
      }
    }
    keysDown.delete(e.code);
  });

  function readGamepad() {
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const gp = pads[0];
    if (!gp) return null;
    const dz = settings.deadzone || 0.08;
    let steer = gp.axes[0] || 0;
    if (Math.abs(steer) < dz) steer = 0;
    else steer = Math.sign(steer) * ((Math.abs(steer) - dz) / (1 - dz));

    const rt = gp.buttons[7] ? gp.buttons[7].value : 0;
    const lt = gp.buttons[6] ? gp.buttons[6].value : 0;
    const rb = gp.buttons[5] ? gp.buttons[5].pressed : false;
    const lb = gp.buttons[4] ? gp.buttons[4].pressed : false;
    const yBtn = gp.buttons[3] ? gp.buttons[3].pressed : false;
    const startBtn = gp.buttons[9] ? gp.buttons[9].pressed : false;

    if (rb && !prevGpButtons.rb) p1ShiftUpQueued = true;
    if (lb && !prevGpButtons.lb) p1ShiftDownQueued = true;
    if (yBtn && !prevGpButtons.y && state.screen === 'racing') cycleCamera(state.player1);
    if (startBtn && !prevGpButtons.start) {
      if (state.screen === 'racing') openOptions(true);
      else if (state.screen === 'paused') closeOptions();
    }
    prevGpButtons = { rb, lb, y: yBtn, start: startBtn };
    return { steer, throttle: rt, brake: lt };
  }

  function getPlayer1Input(nowMs) {
    const k = settings.keys;
    const allowWASD = state.mode !== 'versus';
    let steer = 0;
    if (keysDown.has(k.left) || (allowWASD && keysDown.has('KeyA')) || touchState.left) steer -= 1;
    if (keysDown.has(k.right) || (allowWASD && keysDown.has('KeyD')) || touchState.right) steer += 1;
    let throttle = (keysDown.has(k.accel) || (allowWASD && keysDown.has('KeyW')) || touchState.gas) ? 1 : 0;
    let brake = (keysDown.has(k.brake) || (allowWASD && keysDown.has('KeyS')) || touchState.brk) ? 1 : 0;

    let usingGpSteer = false;
    const gp = readGamepad();
    if (gp) {
      if (Math.abs(gp.steer) > 0.01) { steer = gp.steer; usingGpSteer = true; }
      throttle = Math.max(throttle, gp.throttle);
      brake = Math.max(brake, gp.brake);
    }

    const drift = updateDoubleTapDrift(p1Drift, steer, nowMs, usingGpSteer);
    const shiftUpPressed = p1ShiftUpQueued;
    const shiftDownPressed = p1ShiftDownQueued;
    p1ShiftUpQueued = false;
    p1ShiftDownQueued = false;
    return { steer, throttle, brake, driftKick: drift.driftKick, driftHold: drift.driftHold, shiftUpPressed, shiftDownPressed };
  }

  function getPlayer2Input(nowMs) {
    const k = D.P2_KEYS;
    let steer = 0;
    if (keysDown.has(k.left)) steer -= 1;
    if (keysDown.has(k.right)) steer += 1;
    const throttle = keysDown.has(k.accel) ? 1 : 0;
    const brake = keysDown.has(k.brake) ? 1 : 0;
    const drift = updateDoubleTapDrift(p2Drift, steer, nowMs, false);
    const shiftUpPressed = p2ShiftUpQueued;
    const shiftDownPressed = p2ShiftDownQueued;
    p2ShiftUpQueued = false;
    p2ShiftDownQueued = false;
    return { steer, throttle, brake, driftKick: drift.driftKick, driftHold: drift.driftHold, shiftUpPressed, shiftDownPressed };
  }

  // ==================== SCREEN MANAGEMENT & UI BUILDING ====================
  const screens = {
    title: document.getElementById('screen-title'),
    mode: document.getElementById('screen-mode'),
    car: document.getElementById('screen-car'),
    continue: document.getElementById('screen-continue'),
    result: document.getElementById('screen-result'),
    rankings: document.getElementById('screen-rankings'),
    options: document.getElementById('screen-options')
  };
  const raceHudEl = document.getElementById('race-hud');
  const p2HudEl = document.getElementById('p2-hud');
  const touchEl = document.getElementById('touch-controls');

  function showScreen(name) {
    Object.values(screens).forEach(el => el.classList.remove('active'));
    if (screens[name]) screens[name].classList.add('active');
    state.screen = name;
    const inRace = (name === 'racing' || name === 'paused' || name === 'continue');
    raceHudEl.classList.toggle('active', inRace);
    p2HudEl.classList.toggle('active', inRace && state.mode === 'versus');
    touchEl.classList.toggle('active', name === 'racing' && state.mode !== 'versus');
    if (name !== 'racing') {
      A.updateCarSound(null, false);
    }
  }

  // Build Tachometer 18 LED bars
  const tachoWrap = document.getElementById('tacho-bars');
  const tachoSegs = [];
  for (let i = 0; i < 18; i++) {
    const seg = document.createElement('div');
    seg.className = 'tacho-seg';
    tachoWrap.appendChild(seg);
    tachoSegs.push(seg);
  }

  // Build Stage Cards
  const stageCardsEl = document.getElementById('stage-cards');
  function renderStageCards() {
    stageCardsEl.innerHTML = '';
    D.STAGES.forEach((st, idx) => {
      const card = document.createElement('div');
      card.className = 'choice-card' + (state.selectedStageIdx === idx ? ' selected' : '');
      card.innerHTML = `
        <span class="choice-tag">${st.distanceKm.toFixed(1)} km</span>
        <div class="choice-name">${st.shortName}</div>
        <div class="choice-desc"><strong>${st.primarySurface}</strong><br/>${st.highlight}</div>
      `;
      card.addEventListener('click', () => {
        A.sfx.click();
        state.selectedStageIdx = idx;
        renderStageCards();
        loadBackgroundTrack(st.id);
      });
      stageCardsEl.appendChild(card);
    });
  }

  // Build Vehicle Cards
  const carCardsEl = document.getElementById('car-cards');
  function makePips(val) {
    let html = '<div class="stat-pips">';
    for (let i = 1; i <= 5; i++) html += `<div class="pip${i <= val ? ' on' : ''}"></div>`;
    return html + '</div>';
  }
  function renderCarCards() {
    carCardsEl.innerHTML = '';
    const activeVeh = D.VEHICLES.find(v => v.id === state.selectedCarId) || D.VEHICLES[0];
    const nameEl = document.getElementById('showcase-car-name');
    const roleEl = document.getElementById('showcase-car-role');
    if (nameEl) nameEl.textContent = `${activeVeh.name} (${activeVeh.code}) · ${activeVeh.drive}`;
    if (roleEl) roleEl.textContent = activeVeh.role;
    D.VEHICLES.forEach(v => {
      const card = document.createElement('div');
      card.className = 'choice-card' + (state.selectedCarId === v.id ? ' selected' : '');
      const colCss = `rgb(${Math.round(v.bodyColor[0]*255)},${Math.round(v.bodyColor[1]*255)},${Math.round(v.bodyColor[2]*255)})`;
      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
          <span class="choice-tag">${v.drive}</span>
          <span style="width:26px;height:10px;border-radius:2px;background:${colCss};border:1px solid #fff;"></span>
        </div>
        <div class="choice-name">${v.name}</div>
        <div class="choice-desc" style="min-height:34px;">${v.role}</div>
        <div class="stat-list">
          <div class="stat-row"><span class="stat-label">最高速</span>${makePips(v.stats.speed)}</div>
          <div class="stat-row"><span class="stat-label">加速</span>${makePips(v.stats.accel)}</div>
          <div class="stat-row"><span class="stat-label">旋回</span>${makePips(v.stats.turn)}</div>
          <div class="stat-row"><span class="stat-label">安定</span>${makePips(v.stats.stability)}</div>
        </div>
      `;
      card.addEventListener('click', () => {
        A.sfx.click();
        state.selectedCarId = v.id;
        renderCarCards();
      });
      carCardsEl.appendChild(card);
    });
  }

  function updateSetupHints() {
    document.getElementById('hint-tire').textContent = D.TIRES[state.tireId].desc;
    document.getElementById('hint-susp').textContent = D.SUSPENSIONS[state.suspId].desc;
    document.getElementById('hint-gear').textContent = D.GEAR_RATIOS[state.gearId].desc;
    document.getElementById('hint-trans').textContent = state.transmission === 'AT'
      ? '自動変速でステアリングとドリフトに集中'
      : 'X: シフトアップ / Z: シフトダウン (RB/LB)';
  }

  function bindSegGroup(containerId, onChange) {
    const el = document.getElementById(containerId);
    el.querySelectorAll('.seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        A.sfx.click();
        el.querySelectorAll('.seg-btn').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
        onChange(btn.dataset.val || btn.dataset.diff || btn.dataset.sector);
      });
    });
  }

  // Bind Mode Select
  document.querySelectorAll('#mode-cards .choice-card').forEach(card => {
    card.addEventListener('click', () => {
      A.sfx.click();
      document.querySelectorAll('#mode-cards .choice-card').forEach(c => c.classList.remove('selected'));
      card.classList.add('selected');
      state.mode = card.dataset.mode;
      const showStages = state.mode !== 'arcade';
      document.getElementById('stage-select-area').style.display = showStages ? 'block' : 'none';
      document.getElementById('sector-select-area').style.display = state.mode === 'practice' ? 'block' : 'none';
    });
  });
  bindSegGroup('diff-btns', (v) => { state.difficulty = v; });
  bindSegGroup('sector-btns', (v) => { state.practiceSector = Number(v); });
  bindSegGroup('setup-tire', (v) => { state.tireId = v; updateSetupHints(); });
  bindSegGroup('setup-susp', (v) => { state.suspId = v; updateSetupHints(); });
  bindSegGroup('setup-gear', (v) => { state.gearId = v; updateSetupHints(); });
  bindSegGroup('setup-trans', (v) => { state.transmission = v; updateSetupHints(); });

  // Button Navigation
  document.getElementById('btn-start-game').addEventListener('click', () => {
    A.ensureContext(); A.sfx.click();
    renderStageCards();
    showScreen('mode');
  });
  document.getElementById('btn-mode-back').addEventListener('click', () => { A.sfx.click(); showScreen('title'); });
  document.getElementById('btn-mode-next').addEventListener('click', () => {
    A.sfx.click();
    const stageIdx = state.mode === 'arcade' ? 0 : state.selectedStageIdx;
    const st = D.STAGES[stageIdx];
    // Pre-select recommended tire for convenience
    state.tireId = st.recommendedTire;
    document.querySelectorAll('#setup-tire .seg-btn').forEach(b => b.classList.toggle('selected', b.dataset.val === state.tireId));
    document.getElementById('car-stage-hint').textContent = `${st.name} (${st.primarySurface} / 推奨タイヤ: ${D.TIRES[st.recommendedTire].name})`;
    renderCarCards();
    updateSetupHints();
    showScreen('car');
  });
  document.getElementById('btn-car-back').addEventListener('click', () => { A.sfx.click(); showScreen('mode'); });
  document.getElementById('btn-race-start').addEventListener('click', () => {
    A.ensureContext(); A.sfx.click();
    state.arcadeStageIdx = 0;
    state.arcadeTotalTime = 0;
    state.arcadeRankSum = 0;
    state.arcadeStagesCompleted = 0;
    const startIdx = state.mode === 'arcade' ? 0 : state.selectedStageIdx;
    startRaceStage(startIdx);
  });

  // HUD buttons
  function cycleCamera(car) {
    if (!car) return;
    car.camMode = (car.camMode + 1) % 3;
    A.sfx.click();
    const names = ['後方', 'ボンネット', '車内'];
    document.getElementById('btn-cam-toggle').textContent = `視点 [C]: ${names[state.player1.camMode]}`;
  }
  function toggleMute() {
    A.setMuted(!A.isMuted());
    document.getElementById('btn-mute-toggle').textContent = `音 [M]: ${A.isMuted() ? 'OFF' : 'ON'}`;
  }
  document.getElementById('btn-cam-toggle').addEventListener('click', () => cycleCamera(state.player1));
  document.getElementById('btn-mute-toggle').addEventListener('click', toggleMute);
  document.getElementById('btn-pause-hud').addEventListener('click', () => openOptions(true));

  // Touch buttons (Pointer Events -> event-driven double-tap drift!)
  const bindTouch = (id, key) => {
    const el = document.getElementById(id);
    if (!el) return;
    const dir = key === 'left' ? -1 : (key === 'right' ? 1 : 0);
    const on = (e) => {
      e.preventDefault();
      if (!touchState[key] && dir !== 0 && state.screen === 'racing') {
        registerSteerTapDown(p1Drift, dir, performance.now());
      }
      touchState[key] = true;
    };
    const off = (e) => {
      e.preventDefault();
      if (touchState[key] && dir !== 0 && state.screen === 'racing') {
        registerSteerTapUp(p1Drift, dir, performance.now());
      }
      touchState[key] = false;
    };
    el.addEventListener('pointerdown', on);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
  };
  bindTouch('t-left', 'left');
  bindTouch('t-right', 'right');
  bindTouch('t-gas', 'gas');
  bindTouch('t-brk', 'brk');

  // ==================== OPTIONS / PAUSE / LIVE TUNING ====================
  function syncOptionsUI() {
    document.getElementById('opt-steer-assist').value = settings.steerAssist;
    document.getElementById('opt-auto-brake').checked = settings.autoBrake;
    document.getElementById('opt-relax-time').checked = settings.relaxTime;
    document.getElementById('opt-cam-shake').checked = settings.cameraShake;
    document.getElementById('opt-motion-blur').checked = settings.motionBlur;
    document.getElementById('opt-deadzone').value = settings.deadzone;
    const v = A.getVolumes();
    document.getElementById('opt-vol-bgm').value = v.bgm;
    document.getElementById('opt-vol-sfx').value = v.sfx;
    document.getElementById('opt-vol-voice').value = v.voice;
    renderKeymapUI();
    renderLiveTuningUI();
  }

  function renderKeymapUI() {
    const labels = {
      left: 'ステアリング左 (2回連打: 左ドリフト)', right: 'ステアリング右 (2回連打: 右ドリフト)',
      accel: 'アクセル', brake: 'ブレーキ',
      shiftUp: 'シフトアップ (MT)', shiftDown: 'シフトダウン (MT)',
      camera: '視点切替', pause: 'ポーズ'
    };
    const wrap = document.getElementById('keymap-list');
    wrap.innerHTML = '';
    Object.keys(labels).forEach(act => {
      const row = document.createElement('div');
      row.className = 'opt-row';
      row.innerHTML = `
        <label>${labels[act]}</label>
        <button class="seg-btn" style="max-width:160px;">${remapAction === act ? 'キーを押してください...' : settings.keys[act]}</button>
      `;
      row.querySelector('button').addEventListener('click', () => {
        remapAction = act;
        renderKeymapUI();
      });
      wrap.appendChild(row);
    });
  }

  function renderLiveTuningUI() {
    const wrap = document.getElementById('live-tuning-list');
    wrap.innerHTML = '';
    Object.values(D.SURFACES).forEach(s => {
      const row = document.createElement('div');
      row.className = 'opt-row';
      row.innerHTML = `
        <label>${s.name} グリップ <span style="color:#facc15;font-family:monospace;">${s.grip.toFixed(2)}</span></label>
        <input type="range" min="0.12" max="1.30" step="0.02" value="${s.grip}" />
      `;
      const span = row.querySelector('span');
      row.querySelector('input').addEventListener('input', (e) => {
        s.grip = parseFloat(e.target.value);
        span.textContent = s.grip.toFixed(2);
      });
      wrap.appendChild(row);
    });
    const veh = D.VEHICLES.find(v => v.id === state.selectedCarId) || D.VEHICLES[0];
    const pRow = document.createElement('div');
    pRow.className = 'opt-row';
    pRow.innerHTML = `
      <label>${veh.name} エンジン出力 <span style="color:#4ade80;font-family:monospace;">${veh.enginePower.toFixed(2)}</span></label>
      <input type="range" min="0.70" max="1.50" step="0.02" value="${veh.enginePower}" />
    `;
    const pSpan = pRow.querySelector('span');
    pRow.querySelector('input').addEventListener('input', (e) => {
      veh.enginePower = parseFloat(e.target.value);
      pSpan.textContent = veh.enginePower.toFixed(2);
    });
    wrap.appendChild(pRow);
  }

  function openOptions(fromRace) {
    A.sfx.click();
    state.prevScreenBeforeOptions = fromRace ? 'racing' : state.screen;
    document.getElementById('opt-title').textContent = fromRace ? 'PAUSED' : 'OPTIONS & CONTROLS';
    document.getElementById('pause-race-actions').style.display = fromRace ? 'flex' : 'none';
    syncOptionsUI();
    showScreen('options');
    if (fromRace) state.screen = 'paused';
  }
  function closeOptions() {
    A.sfx.click();
    remapAction = null;
    saveSettings();
    showScreen(state.prevScreenBeforeOptions === 'racing' ? 'racing' : state.prevScreenBeforeOptions);
  }

  document.getElementById('btn-title-options').addEventListener('click', () => openOptions(false));
  document.getElementById('btn-opt-resume').addEventListener('click', closeOptions);
  document.getElementById('btn-pause-restart').addEventListener('click', () => {
    A.sfx.click();
    const idx = state.mode === 'arcade' ? state.arcadeStageIdx : state.selectedStageIdx;
    startRaceStage(idx);
  });
  document.getElementById('btn-pause-quit').addEventListener('click', () => {
    A.sfx.click(); A.stopBGM();
    loadBackgroundTrack('canyon');
    showScreen('title');
  });

  document.querySelectorAll('#opt-tabs .tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      A.sfx.click();
      document.querySelectorAll('#opt-tabs .tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      ['assist', 'audio', 'controls', 'tuning'].forEach(t => {
        document.getElementById(`opt-pane-${t}`).style.display = btn.dataset.tab === t ? 'block' : 'none';
      });
    });
  });

  document.getElementById('opt-steer-assist').addEventListener('change', (e) => { settings.steerAssist = e.target.value; saveSettings(); });
  document.getElementById('opt-auto-brake').addEventListener('change', (e) => { settings.autoBrake = e.target.checked; saveSettings(); });
  document.getElementById('opt-relax-time').addEventListener('change', (e) => { settings.relaxTime = e.target.checked; saveSettings(); });
  document.getElementById('opt-cam-shake').addEventListener('change', (e) => { settings.cameraShake = e.target.checked; saveSettings(); });
  document.getElementById('opt-motion-blur').addEventListener('change', (e) => { settings.motionBlur = e.target.checked; saveSettings(); });
  document.getElementById('opt-deadzone').addEventListener('input', (e) => { settings.deadzone = parseFloat(e.target.value); saveSettings(); });
  document.getElementById('opt-vol-bgm').addEventListener('input', (e) => A.updateVolumes({ bgm: parseFloat(e.target.value) }));
  document.getElementById('opt-vol-sfx').addEventListener('input', (e) => A.updateVolumes({ sfx: parseFloat(e.target.value) }));
  document.getElementById('opt-vol-voice').addEventListener('input', (e) => A.updateVolumes({ voice: parseFloat(e.target.value) }));
  document.getElementById('btn-reset-keys').addEventListener('click', () => {
    settings.keys = { ...D.DEFAULT_KEYS };
    saveSettings();
    renderKeymapUI();
    A.sfx.click();
  });

  // Rankings UI
  let activeRankCat = 'standard';
  function renderRankings() {
    const data = loadRankings()[activeRankCat] || [];
    const wrap = document.getElementById('rank-table-wrap');
    if (data.length === 0) {
      wrap.innerHTML = '<div style="padding:24px;text-align:center;color:#94a3b8;">まだ記録がありません</div>';
      return;
    }
    let html = '<table class="rank-table"><thead><tr><th>#</th><th>DRIVER</th><th>MODE</th><th>STAGE</th><th>VEHICLE</th><th>TIME</th></tr></thead><tbody>';
    data.slice(0, 12).forEach((row, i) => {
      html += `<tr><td><strong>${i + 1}</strong></td><td>${row.name}</td><td>${row.mode}</td><td>${row.stage}</td><td>${row.vehicle}</td><td>${formatTime(row.time)}</td></tr>`;
    });
    html += '</tbody></table>';
    wrap.innerHTML = html;
  }
  document.getElementById('btn-title-rankings').addEventListener('click', () => { A.sfx.click(); renderRankings(); showScreen('rankings'); });
  document.getElementById('btn-rank-close').addEventListener('click', () => { A.sfx.click(); showScreen('title'); });
  document.querySelectorAll('#rank-tabs .tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      A.sfx.click();
      document.querySelectorAll('#rank-tabs .tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      activeRankCat = btn.dataset.cat;
      renderRankings();
    });
  });

  // Continue Screen
  document.getElementById('btn-do-continue').addEventListener('click', () => {
    clearInterval(state.continueTimerId);
    A.sfx.checkpoint();
    state.timeLeft = 40.0;
    state.lastLowTimeBeep = 11;
    state.racePhase = 'running';
    P.resetCarToTrack(state.player1, state.track);
    showScreen('racing');
    showBanner('CONTINUE!', '+40 SEC', 1.6);
  });
  document.getElementById('btn-give-up').addEventListener('click', () => {
    clearInterval(state.continueTimerId);
    A.stopBGM();
    loadBackgroundTrack('canyon');
    showScreen('title');
  });

  // ==================== RACE LIFECYCLE ====================
  function loadBackgroundTrack(stageId) {
    state.track = T.buildTrack(stageId);
    renderer.loadTrack(state.track);
  }

  function showBanner(big, sub = '', dur = 1.4) {
    document.getElementById('banner-big').textContent = big;
    document.getElementById('banner-sub').textContent = sub;
    document.getElementById('center-banner').style.display = 'block';
    state.bannerTimer = dur;
  }

  function startRaceStage(stageIdx) {
    const stMeta = D.STAGES[stageIdx] || D.STAGES[0];
    state.track = T.buildTrack(stMeta.id);
    renderer.loadTrack(state.track);

    let startS = 18;
    if (state.mode === 'practice') {
      const sectorFracs = [0.006, 0.35, 0.68];
      startS = Math.max(18, Math.round(state.track.length * sectorFracs[state.practiceSector]));
    }

    state.cars = [];
    state.player1 = P.createCarState({
      id: 'p1',
      name: 'PLAYER 1',
      isPlayer: true,
      vehicleId: state.selectedCarId,
      tireId: state.tireId,
      suspId: state.suspId,
      gearId: state.gearId,
      transmission: state.transmission,
      track: state.track,
      startS,
      startLat: state.mode === 'versus' ? -2.2 : 0
    });
    state.cars.push(state.player1);

    // Advance checkpoint index if starting mid-track in practice
    while (state.player1.nextCheckpointIdx < state.track.checkpoints.length - 1 &&
           state.track.checkpoints[state.player1.nextCheckpointIdx].s < startS + 40) {
      state.player1.nextCheckpointIdx++;
    }

    state.player2 = null;
    if (state.mode === 'versus') {
      const p2Veh = D.VEHICLES[(D.VEHICLES.findIndex(v => v.id === state.selectedCarId) + 1) % D.VEHICLES.length];
      state.player2 = P.createCarState({
        id: 'p2',
        name: 'PLAYER 2',
        isPlayer: true,
        vehicleId: p2Veh.id,
        tireId: state.tireId,
        suspId: state.suspId,
        gearId: state.gearId,
        transmission: 'AT',
        track: state.track,
        startS,
        startLat: 2.2
      });
      state.cars.push(state.player2);
    }

    // Spawn 14 AI Rivals in Arcade Mode (Spec Section 2: 15台中15位からスタート!)
    if (state.mode === 'arcade') {
      for (let i = 0; i < 14; i++) {
        const veh = D.VEHICLES[i % D.VEHICLES.length];
        // Spread rivals smoothly ahead from +28m to +1250m so overtaking happens continuously!
        const aiS = Math.min(state.track.finishS - 280, startS + 28 + i * 86 + (i % 2) * 14);
        const aiLat = (i % 2 === 0 ? -1 : 1) * 2.1;
        // Slight skill gradient from backmarker to front-runner
        const skill = 0.87 + (i / 13) * 0.14;
        const aiCar = P.createCarState({
          id: `ai_${i}`,
          name: `RIVAL ${14 - i}`,
          isAI: true,
          vehicleId: veh.id,
          tireId: stMeta.recommendedTire,
          suspId: 'medium',
          gearId: 'standard',
          track: state.track,
          startS: aiS,
          startLat: aiLat,
          aiSkill: skill
        });
        state.cars.push(aiCar);
      }
    }

    state.ghostSystem = state.mode === 'timeattack' ? P.createGhostSystem(stMeta.id) : null;
    if (state.ghostSystem) state.ghostSystem.resetRecording();

    state.coDriver = P.createCoDriver(state.track);
    state.coDriver.reset(startS);
    resetDoubleTapDrift(p1Drift);
    resetDoubleTapDrift(p2Drift);

    state.racePhase = 'countdown';
    state.countdownTimer = 3.2;
    state.lastCountdownInt = 4;
    state.elapsed = 0;
    const baseTime = D.PHYSICS.startTimeSeconds * (settings.relaxTime ? 1.3 : 1.0);
    state.timeLeft = baseTime;
    state.lastLowTimeBeep = 11;
    state.coastTimer = 0;
    state.splitText = '';
    state.splitTimer = 0;
    state.activeNote = null;
    state.surfaceAlert = null;
    state.surfaceAlertTimer = 0;
    state.currentRank = state.mode === 'arcade' ? 15 : 1;

    document.getElementById('hud-stage-name').textContent = stMeta.name;
    document.getElementById('hud-trans').textContent = state.transmission;
    document.getElementById('hud-pos-total').textContent = state.mode === 'arcade' ? '/15' : (state.mode === 'versus' ? '/2' : '');
    document.getElementById('hud-pos-label').textContent = state.mode === 'timeattack' ? 'GHOST RUN' : 'POSITION';
    document.getElementById('hud-timer-label').textContent = (state.mode === 'arcade') ? 'TIME LEFT' : 'MODE';
    document.getElementById('hud-codriver').classList.remove('visible');
    document.getElementById('btn-cam-toggle').textContent = '視点 [C]: 後方';

    A.startBGM(stMeta.bgmTheme);
    showScreen('racing');
  }

  function finishRace(winnerName = null) {
    state.racePhase = 'finished';
    A.sfx.finish();
    const stMeta = state.track.stageMeta;
    const resTitle = document.getElementById('res-title');
    const resSub = document.getElementById('res-subtitle');
    const resBody = document.getElementById('res-body');
    const resActions = document.getElementById('res-actions');
    const rankForm = document.getElementById('res-rank-form');
    document.getElementById('rank-saved-msg').textContent = '';

    resSub.textContent = stMeta.name;
    rankForm.style.display = 'none';
    resActions.innerHTML = '';

    let pendingRankEntry = null;

    if (state.mode === 'arcade') {
      const rank = computeRank(state.player1);
      state.arcadeTotalTime += state.elapsed;
      state.arcadeRankSum += rank;
      state.arcadeStagesCompleted++;

      const isFinalStage = state.arcadeStageIdx === 3;
      const afterStage3 = state.arcadeStageIdx === 2;
      const qualifiedFinal = afterStage3 && rank === 1;

      if (isFinalStage) {
        resTitle.textContent = rank === 1 ? 'CHAMPION! 全ステージ制覇!' : 'FINAL STAGE FINISH!';
        resBody.innerHTML = `
          <div>最終ステージ順位: <strong style="color:#facc15;font-size:22px;">${rank} 位 / 15台</strong></div>
          <div>ステージタイム: <strong>${formatTime(state.elapsed)}</strong></div>
          <div>総合タイム (全4ステージ): <strong style="color:#4ade80;font-size:20px;">${formatTime(state.arcadeTotalTime)}</strong></div>
          <div>使用車両: ${state.player1.vehicle.name} (${state.transmission})</div>
        `;
        pendingRankEntry = {
          mode: 'ARCADE (ALL)',
          stage: '全4ステージ',
          vehicle: state.player1.vehicle.name,
          time: state.arcadeTotalTime,
          rank
        };
        rankForm.style.display = 'block';
        resActions.innerHTML = `
          <button class="btn btn-primary" id="ra-retry"><span>最初からもう一度</span></button>
          <button class="btn btn-secondary" id="ra-title"><span>タイトルへ</span></button>
        `;
      } else if (afterStage3 && !qualifiedFinal) {
        resTitle.textContent = `ARCADE FINISH (${rank}位)`;
        resBody.innerHTML = `
          <div>ステージ3順位: <strong style="color:#facc15;font-size:22px;">${rank} 位 / 15台</strong></div>
          <div>総合タイム (3ステージ): <strong>${formatTime(state.arcadeTotalTime)}</strong></div>
          <div style="color:#fbbf24;margin-top:8px;">※ 総合1位になると最終ステージ「火山の高原」へ進出できます！</div>
        `;
        pendingRankEntry = {
          mode: 'ARCADE (3STG)',
          stage: 'ステージ1-3',
          vehicle: state.player1.vehicle.name,
          time: state.arcadeTotalTime,
          rank
        };
        rankForm.style.display = 'block';
        resActions.innerHTML = `
          <button class="btn btn-primary" id="ra-retry"><span>リトライ</span></button>
          <button class="btn btn-secondary" id="ra-title"><span>タイトルへ</span></button>
        `;
      } else {
        const nextIdx = state.arcadeStageIdx + 1;
        const nextStage = D.STAGES[nextIdx];
        resTitle.textContent = qualifiedFinal ? 'FINAL STAGE UNLOCKED!!' : `STAGE ${state.arcadeStageIdx + 1} CLEAR!`;
        resBody.innerHTML = `
          <div>現在順位 (引継ぎ): <strong style="color:#facc15;font-size:24px;">${rank} 位 / 15台</strong></div>
          <div>ステージタイム: <strong>${formatTime(state.elapsed)}</strong></div>
          <div>残り時間ボーナス: <strong>${state.timeLeft.toFixed(1)} 秒</strong></div>
          <div style="margin-top:10px;color:#38bdf8;font-weight:800;">NEXT → ${nextStage.name} (${nextStage.primarySurface})</div>
        `;
        resActions.innerHTML = `
          <button class="btn btn-primary" id="ra-next"><span>次のステージへ →</span></button>
          <button class="btn btn-secondary" id="ra-title"><span>タイトルへ</span></button>
        `;
        setTimeout(() => {
          const btnNext = document.getElementById('ra-next');
          if (btnNext) btnNext.addEventListener('click', () => {
            A.sfx.click();
            state.arcadeStageIdx = nextIdx;
            // Automatically equip recommended tire for next stage in arcade flow
            state.tireId = nextStage.recommendedTire;
            startRaceStage(nextIdx);
          });
        }, 0);
      }
    } else if (state.mode === 'timeattack') {
      const isNewBest = state.ghostSystem.saveIfBest(state.elapsed, state.player1.vehicleId);
      const best = state.ghostSystem.getBestTime();
      resTitle.textContent = isNewBest ? 'NEW RECORD! ゴースト保存完了' : 'TIME ATTACK FINISH!';
      resBody.innerHTML = `
        <div>完走タイム: <strong style="color:#facc15;font-size:26px;">${formatTime(state.elapsed)}</strong></div>
        <div>コースベスト (ゴースト): <strong>${formatTime(best)}</strong></div>
        <div>使用車両: ${state.player1.vehicle.name} / ${D.TIRES[state.tireId].name}</div>
      `;
      pendingRankEntry = {
        mode: 'TIME ATTACK',
        stage: stMeta.shortName,
        vehicle: state.player1.vehicle.name,
        time: state.elapsed,
        rank: 1
      };
      rankForm.style.display = 'block';
      resActions.innerHTML = `
        <button class="btn btn-primary" id="ra-retry"><span>ゴーストと再挑戦</span></button>
        <button class="btn btn-secondary" id="ra-title"><span>タイトルへ</span></button>
      `;
    } else if (state.mode === 'versus') {
      resTitle.textContent = `${winnerName || 'PLAYER 1'} WINS!`;
      resBody.innerHTML = `
        <div>勝者: <strong style="color:#4ade80;font-size:24px;">${winnerName}</strong></div>
        <div>完走タイム: <strong>${formatTime(state.elapsed)}</strong></div>
      `;
      resActions.innerHTML = `
        <button class="btn btn-primary" id="ra-retry"><span>もう1戦！</span></button>
        <button class="btn btn-secondary" id="ra-title"><span>タイトルへ</span></button>
      `;
    } else {
      resTitle.textContent = 'PRACTICE RUN COMPLETE!';
      resBody.innerHTML = `
        <div>区間タイム: <strong style="color:#facc15;font-size:24px;">${formatTime(state.elapsed)}</strong></div>
        <div>練習区間: ${['序盤', '中盤', '終盤'][state.practiceSector]}</div>
      `;
      resActions.innerHTML = `
        <button class="btn btn-primary" id="ra-retry"><span>同じ区間を反復</span></button>
        <button class="btn btn-secondary" id="ra-title"><span>タイトルへ</span></button>
      `;
    }

    // Bind save ranking button
    const saveBtn = document.getElementById('btn-save-rank');
    saveBtn.onclick = () => {
      if (!pendingRankEntry) return;
      const name = (document.getElementById('rank-name-input').value || 'ACE').trim().toUpperCase().slice(0, 10);
      const cat = isAssistedRun() ? 'assisted' : 'standard';
      const all = loadRankings();
      all[cat].push({ ...pendingRankEntry, name });
      all[cat].sort((a, b) => a.time - b.time);
      all[cat] = all[cat].slice(0, 25);
      saveRankings(all);
      A.sfx.checkpoint();
      document.getElementById('rank-saved-msg').textContent = `登録しました (${cat === 'assisted' ? '緩和枠' : '標準枠'})`;
      pendingRankEntry = null;
    };

    setTimeout(() => {
      const retryBtn = document.getElementById('ra-retry');
      if (retryBtn) retryBtn.addEventListener('click', () => {
        A.sfx.click();
        if (state.mode === 'arcade') {
          state.arcadeStageIdx = 0; state.arcadeTotalTime = 0; state.arcadeRankSum = 0;
          startRaceStage(0);
        } else {
          startRaceStage(state.selectedStageIdx);
        }
      });
      const titleBtn = document.getElementById('ra-title');
      if (titleBtn) titleBtn.addEventListener('click', () => {
        A.sfx.click(); A.stopBGM();
        loadBackgroundTrack('canyon');
        showScreen('title');
      });
    }, 0);

    showScreen('result');
  }

  function openContinueScreen() {
    showScreen('continue');
    state.continueCountdown = 9;
    document.getElementById('continue-countdown').textContent = '9';
    clearInterval(state.continueTimerId);
    state.continueTimerId = setInterval(() => {
      state.continueCountdown--;
      document.getElementById('continue-countdown').textContent = String(Math.max(0, state.continueCountdown));
      A.sfx.countdown(false);
      if (state.continueCountdown <= 0) {
        clearInterval(state.continueTimerId);
        A.stopBGM();
        loadBackgroundTrack('canyon');
        showScreen('title');
      }
    }, 1000);
  }

  function computeRank(targetCar) {
    let rank = 1;
    for (const c of state.cars) {
      if (c !== targetCar && c.s > targetCar.s) rank++;
    }
    return rank;
  }

  function formatTime(sec) {
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const r = s - m * 60;
    const whole = Math.floor(r);
    const cs = Math.floor((r - whole) * 100);
    return `${String(m).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  // ==================== PARTICLE & SKID EMITTERS ====================
  function emitCarEffects(car, dt) {
    if (!car.grounded || car.speed < 4) {
      car.lastSkidPos = null;
      return;
    }
    const surf = D.SURFACES[car.surface];
    const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
    const rearCenterX = car.x - sy * 1.35;
    const rearCenterZ = car.z + cy * 1.35;
    const rx = cy, rz = sy;

    const slipFactor = Math.min(1, Math.max(0, (car.slipAngleDeg - 5) / 26));
    const dustChance = (surf.particleRate * (car.speed / 38) * (0.25 + slipFactor * 1.35)) * (dt * 60);

    if (Math.random() < dustChance) {
      for (const side of [-0.88, 0.88]) {
        if (Math.random() > 0.65) continue;
        const wx = rearCenterX + rx * side;
        const wz = rearCenterZ + rz * side;
        renderer.spawnParticle(
          wx + (Math.random() - 0.5) * 0.3,
          car.y + 0.18,
          wz + (Math.random() - 0.5) * 0.3,
          -car.vx * 0.18 + (Math.random() - 0.5) * 2.2,
          1.4 + Math.random() * 2.2 + slipFactor * 1.8,
          -car.vz * 0.18 + (Math.random() - 0.5) * 2.2,
          surf.particleColor,
          0.45 + slipFactor * 0.55,
          0.42 + Math.random() * 0.35
        );
      }
    }

    // Visual-only damage smoke puff (Spec Section 5: 見た目だけ)
    if (car.visualDamage > 0.45 && Math.random() < dt * 8) {
      const fx = Math.sin(car.yaw), fz = -Math.cos(car.yaw);
      renderer.spawnParticle(car.x + fx * 1.6, car.y + 0.95, car.z + fz * 1.6, 0, 2.2, 0, [0.82, 0.84, 0.88], 0.4, 0.45);
    }

    // Skid marks on drift or hard braking
    if ((car.isDrifting || (car.braking && car.speed > 14)) && car.isPlayer) {
      const curL = [rearCenterX - rx * 0.88, car.groundY, rearCenterZ - rz * 0.88];
      const curR = [rearCenterX + rx * 0.88, car.groundY, rearCenterZ + rz * 0.88];
      if (car.lastSkidPos) {
        const dL = Math.hypot(curL[0] - car.lastSkidPos.L[0], curL[2] - car.lastSkidPos.L[2]);
        if (dL > 0.45 && dL < 4.5) {
          renderer.addSkidQuad(...car.lastSkidPos.L, ...curL, rx, rz, 0.28, surf.skidColor);
          renderer.addSkidQuad(...car.lastSkidPos.R, ...curR, rx, rz, 0.28, surf.skidColor);
          car.lastSkidPos = { L: curL, R: curR };
        }
      } else {
        car.lastSkidPos = { L: curL, R: curR };
      }
    } else {
      car.lastSkidPos = null;
    }
  }

  // ==================== HUD DOM & 2D CANVAS (MINIMAP + COCKPIT) ====================
  const ARROW_CHARS = { left: '↰', right: '↱', jump: '▲', ice: '❄', surface: '!' };

  function updateRaceHUD() {
    const c = state.player1;
    if (!c) return;

    // Position
    if (state.mode === 'arcade') {
      state.currentRank = computeRank(c);
      document.getElementById('hud-pos').textContent = String(state.currentRank);
    } else if (state.mode === 'versus') {
      document.getElementById('hud-pos').textContent = c.s >= state.player2.s ? '1' : '2';
      document.getElementById('p2-telemetry').textContent =
        `${state.player2.speedKmh} km/h · G${state.player2.gear < 0 ? 'R' : state.player2.gear} · ${Math.round((state.player2.s / state.track.finishS) * 100)}%`;
    } else if (state.mode === 'timeattack') {
      document.getElementById('hud-pos').textContent = state.ghostSystem.hasGhost() ? 'VS' : 'TA';
    } else {
      document.getElementById('hud-pos').textContent = 'PR';
    }

    // Remaining Time (Arcade) or Mode Tag
    const timerBox = document.getElementById('hud-timer-box');
    const timerVal = document.getElementById('hud-timer');
    if (state.mode === 'arcade') {
      timerVal.textContent = Math.max(0, state.timeLeft).toFixed(1);
      timerBox.classList.toggle('low-time', state.timeLeft <= D.PHYSICS.lowTimeWarning && state.racePhase === 'running');
    } else {
      timerVal.textContent = state.mode === 'timeattack' ? 'FREE' : (state.mode === 'practice' ? 'DRILL' : '2P VS');
      timerBox.classList.remove('low-time');
    }

    // Elapsed Time & Progress
    document.getElementById('hud-elapsed').textContent = formatTime(state.elapsed);
    const pct = Math.min(100, Math.round((c.s / state.track.finishS) * 100));
    document.getElementById('hud-progress').textContent = `${(c.s / 1000).toFixed(2)} / ${(state.track.finishS / 1000).toFixed(2)} km (${pct}%)`;

    const splitEl = document.getElementById('hud-split');
    if (state.splitTimer > 0) {
      splitEl.textContent = state.splitText;
      splitEl.className = 'hud-split ' + (state.splitGood ? 'split-good' : 'split-bad');
    } else {
      splitEl.textContent = '';
    }

    // Speed, Gear, Tachometer
    document.getElementById('hud-speed').textContent = String(c.speedKmh);
    document.getElementById('hud-gear').textContent = c.gear < 0 ? 'R' : String(c.gear);
    const rpmRatio = Math.max(0, Math.min(1, (c.rpm - 1200) / 6800));
    const litCount = Math.round(rpmRatio * tachoSegs.length);
    for (let i = 0; i < tachoSegs.length; i++) {
      if (i < litCount) {
        tachoSegs[i].className = 'tacho-seg ' + (i >= 14 ? 'on-red' : (i >= 9 ? 'on-mid' : 'on-low'));
      } else {
        tachoSegs[i].className = 'tacho-seg';
      }
    }

    // Surface & Drift Angle
    const surf = D.SURFACES[c.surface];
    const surfEl = document.getElementById('hud-surface');
    surfEl.textContent = `${surf.name} (${surf.grip.toFixed(2)})`;
    surfEl.style.background = surf.badgeColor;

    const driftEl = document.getElementById('hud-drift');
    const deg = Math.round(c.slipAngleDeg);
    if (c.isStalling) {
      driftEl.textContent = `STALL! ${deg}°`;
      driftEl.className = 'drift-badge stalling';
    } else if (c.isDrifting) {
      driftEl.textContent = `DRIFT ${deg}°`;
      driftEl.className = 'drift-badge drifting';
    } else {
      driftEl.textContent = `GRIP ${deg}°`;
      driftEl.className = 'drift-badge';
    }

    // Co-Driver Pace Note Box
    const cdBox = document.getElementById('hud-codriver');
    const noteToShow = state.surfaceAlertTimer > 0 ? state.surfaceAlert : state.activeNote;
    if (noteToShow) {
      cdBox.classList.add('visible');
      const arr = document.getElementById('cd-arrow');
      arr.textContent = noteToShow.grade > 0 ? `${ARROW_CHARS[noteToShow.dir] || ''}${noteToShow.grade}` : (ARROW_CHARS[noteToShow.dir] || '!');
      arr.className = 'cd-arrow ' + (noteToShow.grade > 0 ? `sev-${noteToShow.grade}` : (noteToShow.dir === 'ice' ? 'sev-ice' : 'sev-jump'));
      document.getElementById('cd-text').textContent = noteToShow.text;
      document.getElementById('cd-chain').textContent = noteToShow.chainText ? `→ ${noteToShow.chainText}` : (noteToShow.hazard || '');
    } else {
      cdBox.classList.remove('visible');
    }

    // Speed radial vignette effect (Motion Blur setting)
    if (settings.motionBlur && c.speedKmh > 135) {
      speedFxEl.style.opacity = String(Math.min(0.85, (c.speedKmh - 135) / 85));
    } else {
      speedFxEl.style.opacity = '0';
    }
  }

  // Draw 2D Minimap (Bottom-Left) + Cockpit Dashboard/Steering Wheel (when in Cockpit cam)
  function drawHudCanvas(w, h) {
    if (hudCanvas.width !== w || hudCanvas.height !== h) {
      hudCanvas.width = w;
      hudCanvas.height = h;
    }
    hudCtx.clearRect(0, 0, w, h);
    if (state.screen !== 'racing' && state.screen !== 'paused' && state.screen !== 'continue') return;
    if (!state.track || !state.player1) return;

    const dpr = w / Math.max(1, hudCanvas.clientWidth);

    // 1. Cockpit View Overlay (Spec Section 9: 車内視点)
    if (state.player1.camMode === 2 && state.mode !== 'versus') {
      drawCockpitOverlay(hudCtx, w, h, state.player1);
    }

    // 2. Course Minimap (Bottom-Left, Spec Section 9 — responsive sizing)
    const cssMapSize = Math.min(148, Math.max(92, Math.floor(hudCanvas.clientWidth * 0.24)));
    const mapSize = Math.round(cssMapSize * dpr);
    const pad = Math.round(12 * dpr);
    const mx = pad;
    const my = h - mapSize - pad;

    hudCtx.save();
    hudCtx.fillStyle = 'rgba(11, 19, 32, 0.78)';
    hudCtx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    hudCtx.lineWidth = Math.max(1, dpr);
    hudCtx.fillRect(mx, my, mapSize, mapSize);
    hudCtx.strokeRect(mx, my, mapSize, mapSize);

    const b = state.track.bounds;
    const spanX = Math.max(10, b.maxX - b.minX);
    const spanZ = Math.max(10, b.maxZ - b.minZ);
    const scale = (mapSize - 24 * dpr) / Math.max(spanX, spanZ);
    const offX = mx + mapSize * 0.5 - ((b.minX + b.maxX) * 0.5) * scale;
    const offY = my + mapSize * 0.5 - ((b.minZ + b.maxZ) * 0.5) * scale;

    // Draw track segments colored by surface!
    const samples = state.track.samples;
    hudCtx.lineWidth = Math.max(2.5, 3.2 * dpr);
    hudCtx.lineCap = 'round';
    for (let i = 0; i < samples.length - 4; i += 4) {
      const a = samples[i], bPt = samples[i + 4];
      hudCtx.strokeStyle = D.SURFACES[a.surface].badgeColor;
      hudCtx.beginPath();
      hudCtx.moveTo(offX + a.x * scale, offY + a.z * scale);
      hudCtx.lineTo(offX + bPt.x * scale, offY + bPt.z * scale);
      hudCtx.stroke();
    }

    // Checkpoints
    for (const cp of state.track.checkpoints) {
      const sp = state.track.sampleAt(cp.s);
      hudCtx.fillStyle = cp.isFinish ? '#ffffff' : '#facc15';
      hudCtx.beginPath();
      hudCtx.arc(offX + sp.x * scale, offY + sp.z * scale, 3.5 * dpr, 0, Math.PI * 2);
      hudCtx.fill();
    }

    // Rivals
    for (const car of state.cars) {
      if (car.isPlayer) continue;
      hudCtx.fillStyle = '#f87171';
      hudCtx.beginPath();
      hudCtx.arc(offX + car.x * scale, offY + car.z * scale, 2.5 * dpr, 0, Math.PI * 2);
      hudCtx.fill();
    }

    // Player 1 arrow
    const px = offX + state.player1.x * scale;
    const py = offY + state.player1.z * scale;
    hudCtx.save();
    hudCtx.translate(px, py);
    hudCtx.rotate(state.player1.yaw);
    hudCtx.fillStyle = '#fde047';
    hudCtx.strokeStyle = '#0f172a';
    hudCtx.lineWidth = 1.5 * dpr;
    hudCtx.beginPath();
    hudCtx.moveTo(0, -6.5 * dpr);
    hudCtx.lineTo(4.8 * dpr, 5.0 * dpr);
    hudCtx.lineTo(-4.8 * dpr, 5.0 * dpr);
    hudCtx.closePath();
    hudCtx.fill();
    hudCtx.stroke();
    hudCtx.restore();
    hudCtx.restore();
  }

  function drawCockpitOverlay(ctx, w, h, car) {
    ctx.save();
    // Roll cage A-pillars & roof visor
    ctx.fillStyle = '#0d1117';
    ctx.fillRect(0, 0, w, h * 0.065);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(w * 0.10, 0); ctx.lineTo(w * 0.04, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w, 0); ctx.lineTo(w * 0.90, 0); ctx.lineTo(w * 0.96, h); ctx.lineTo(w, h); ctx.closePath();
    ctx.fill();

    // Carbon rally dashboard cowl
    const dashY = h * 0.80;
    ctx.fillStyle = '#141923';
    ctx.beginPath();
    ctx.moveTo(0, h);
    ctx.lineTo(0, dashY + h * 0.04);
    ctx.quadraticCurveTo(w * 0.5, dashY - h * 0.04, w, dashY + h * 0.04);
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Animated Rally Steering Wheel (left/center-left rally position)
    const wx = w * 0.38;
    const wy = h * 0.91;
    const rad = Math.min(w, h) * 0.16;
    ctx.save();
    ctx.translate(wx, wy);
    ctx.rotate(car.steerVisual * 1.45);
    // Wheel spokes
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = rad * 0.14;
    ctx.beginPath();
    ctx.moveTo(-rad * 0.85, 0); ctx.lineTo(rad * 0.85, 0);
    ctx.moveTo(0, 0); ctx.lineTo(0, rad * 0.85);
    ctx.stroke();
    // Wheel rim
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = rad * 0.17;
    ctx.beginPath(); ctx.arc(0, 0, rad, 0, Math.PI * 2); ctx.stroke();
    // Iconic Yellow Rally Center Marker at Top!
    ctx.strokeStyle = '#facc15';
    ctx.lineWidth = rad * 0.17;
    ctx.beginPath(); ctx.arc(0, 0, rad, -Math.PI * 0.5 - 0.14, -Math.PI * 0.5 + 0.14); ctx.stroke();
    // Hub
    ctx.fillStyle = '#0f172a';
    ctx.beginPath(); ctx.arc(0, 0, rad * 0.24, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    ctx.restore();
  }

  // ==================== MAIN 120Hz PHYSICS + 60FPS RENDER LOOP ====================
  let lastTime = performance.now();
  let physAccum = 0;

  function tick(now) {
    requestAnimationFrame(tick);
    const frameDt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;

    const { w, h } = renderer.resize();

    // Attract / Menu 3D Camera Flyover or Car Showcase!
    if (state.screen === 'title' || state.screen === 'mode' || state.screen === 'rankings' ||
        (state.screen === 'options' && state.prevScreenBeforeOptions !== 'racing') || state.screen === 'result') {
      state.attractTime += frameDt;
      if (state.track) {
        const flyS = (state.attractTime * 34) % (state.track.length - 120);
        const sp = state.track.sampleAt(flyS);
        const spAhead = state.track.sampleAt(flyS + 45);
        const sway = Math.sin(state.attractTime * 0.5) * 4.5;
        renderer.renderViewport({
          x: 0, y: 0, w, h,
          camPos: [sp.x + sp.rx * sway, sp.y + 5.2, sp.z + sp.rz * sway],
          camTarget: [spAhead.x, spAhead.y + 1.5, spAhead.z],
          fovDeg: 64,
          hidePlayerBody: false
        }, [], null);
      }
      drawHudCanvas(w, h);
      return;
    }

    // Live 3D Rotating Vehicle Showcase framed cleanly in the open upper half of Car Select!
    if (state.screen === 'car') {
      state.attractTime += frameDt;
      if (state.track) {
        const sp = state.track.sampleAt(80);
        const showcaseCar = {
          id: 'showcase',
          vehicleId: state.selectedCarId,
          x: sp.x, y: sp.y, z: sp.z, groundY: sp.y,
          yaw: sp.heading + 0.55 + state.attractTime * 0.52,
          pitch: 0, roll: 0, wheelSpin: state.attractTime * 1.4,
          steerVisual: Math.sin(state.attractTime * 0.8) * 0.38
        };
        const camX = sp.x + sp.rx * 3.3 - sp.fx * 4.4;
        const camZ = sp.z + sp.rz * 3.3 - sp.fz * 4.4;
        renderer.renderViewport({
          x: 0, y: 0, w, h,
          camPos: [camX, sp.y + 1.65, camZ],
          camTarget: [sp.x, sp.y - 0.55, sp.z],
          fovDeg: 42,
          hidePlayerBody: false
        }, [showcaseCar], null);
      }
      drawHudCanvas(w, h);
      return;
    }

    // Active Race (or Paused/Continue freeze)
    if (state.screen === 'racing') {
      // Countdown Phase
      if (state.racePhase === 'countdown') {
        state.countdownTimer -= frameDt;
        const curInt = Math.ceil(state.countdownTimer);
        if (curInt !== state.lastCountdownInt && curInt >= 1 && curInt <= 3) {
          state.lastCountdownInt = curInt;
          A.sfx.countdown(false);
          showBanner(String(curInt), state.track.stageMeta.shortName, 0.85);
        }
        if (state.countdownTimer <= 0) {
          state.racePhase = 'running';
          A.sfx.countdown(true);
          showBanner('GO!!', '全開で駆け抜けろ！', 1.1);
        }
      }

      // Fixed 120Hz Physics Substepping (Spec Section 5)
      const FIXED_DT = D.PHYSICS.fixedDt;
      physAccum += frameDt;
      const events = [];
      const diffMult = D.DIFFICULTY[state.difficulty].speedMult;
      const frameP1 = getPlayer1Input(now);
      const frameP2 = state.player2 ? getPlayer2Input(now) : null;
      let firstSubstep = true;

      while (physAccum >= FIXED_DT) {
        physAccum -= FIXED_DT;

        if (state.racePhase === 'running' || state.racePhase === 'coasting') {
          if (state.racePhase === 'running') {
            state.elapsed += FIXED_DT;
            if (state.mode === 'arcade') {
              state.timeLeft -= FIXED_DT;
              // Low time warning beep every second <= 10s (Spec Section 3)
              const secCeil = Math.ceil(state.timeLeft);
              if (state.timeLeft <= D.PHYSICS.lowTimeWarning && secCeil < state.lastLowTimeBeep && secCeil > 0) {
                state.lastLowTimeBeep = secCeil;
                A.sfx.lowTime();
              }
              if (state.timeLeft <= 0) {
                state.timeLeft = 0;
                state.racePhase = 'coasting';
                state.coastTimer = D.PHYSICS.coastSeconds;
                showBanner('TIME OVER', '惰性走行中...', 2.8);
              }
            }
          } else if (state.racePhase === 'coasting') {
            // Spec Section 3: 3 seconds of coasting before Continue prompt
            state.coastTimer -= FIXED_DT;
            if (state.coastTimer <= 0) {
              openContinueScreen();
              break;
            }
          }

          // Step Player 1
          const p1In = state.racePhase === 'coasting'
            ? { steer: frameP1.steer, throttle: 0, brake: 0.15, driftKick: false, driftHold: false }
            : (firstSubstep ? frameP1 : { ...frameP1, shiftUpPressed: false, shiftDownPressed: false });
          P.stepCarPhysics(state.player1, p1In, state.track, FIXED_DT, settings, events);

          // Step Player 2 (2P Split-Screen)
          if (state.player2 && frameP2) {
            const p2In = firstSubstep ? frameP2 : { ...frameP2, shiftUpPressed: false, shiftDownPressed: false };
            P.stepCarPhysics(state.player2, p2In, state.track, FIXED_DT, settings, null);
          }
          firstSubstep = false;

          // Step 14 AI Rivals (Arcade)
          if (state.mode === 'arcade') {
            for (const car of state.cars) {
              if (!car.isAI) continue;
              const aiIn = P.computeAIInput(car, state.track, state.cars, state.player1.s, diffMult, FIXED_DT);
              P.stepCarPhysics(car, aiIn, state.track, FIXED_DT, settings, null);
            }
          }

          P.resolveCarCollisions(state.cars);

          // Ghost recording (30Hz)
          if (state.ghostSystem && state.racePhase === 'running') {
            state.ghostSystem.record(state.player1, state.elapsed, FIXED_DT);
          }

          // Checkpoints & Finish detection
          const cps = state.track.checkpoints;
          const cp = cps[state.player1.nextCheckpointIdx];
          if (cp && state.player1.s >= cp.s) {
            state.player1.nextCheckpointIdx++;
            if (cp.isFinish) {
              state.player1.finished = true;
              finishRace('PLAYER 1');
              break;
            } else {
              // Intermediate Checkpoint!
              const bonus = Math.round(cp.bonus * (settings.relaxTime ? 1.3 : 1.0));
              if (state.mode === 'arcade') {
                state.timeLeft += bonus;
                showBanner('CHECKPOINT!', `+${bonus} SEC`, 1.45);
              } else {
                showBanner(`SECTOR ${cp.id} CLEAR!`, formatTime(state.elapsed), 1.3);
              }
              A.sfx.checkpoint();
              // Compute split delta vs par pace
              const parPace = (cp.s / 37.5);
              const delta = state.elapsed - parPace;
              state.splitText = `${delta <= 0 ? '' : '+'}${delta.toFixed(2)}s`;
              state.splitGood = delta <= 0;
              state.splitTimer = 3.8;
            }
          }

          // P2 Finish check in 2P Versus
          if (state.player2 && state.player2.s >= state.track.finishS) {
            state.player2.finished = true;
            finishRace('PLAYER 2');
            break;
          }
        } else {
          // During countdown, allow revving engine slightly on throttle!
          state.player1.throttle = frameP1.throttle;
          state.player1.rpm = 1600 + frameP1.throttle * 4600;
        }
      }

      // Process physics events (SFX)
      for (const ev of events) {
        if (ev.type === 'wall') A.sfx.wallHit(ev.intensity, ev.headOn);
        else if (ev.type === 'land') A.sfx.land(ev.intensity);
        else if (ev.type === 'reset') showBanner('RECOVERY', 'コースへ復帰しました', 1.1);
      }

      // Wrong-way warning banner
      if (state.player1.wrongWay && state.bannerTimer <= 0) {
        showBanner('WRONG WAY!', '逆走しています (3秒で自動復帰)', 0.4);
      }

      // Co-Driver update
      if (state.racePhase === 'running' && state.coDriver) {
        state.activeNote = state.coDriver.update(state.player1, frameDt, (note, speech, isSurface) => {
          if (isSurface) {
            state.surfaceAlert = note;
            state.surfaceAlertTimer = 2.4;
          }
          A.speakCoDriver(speech);
        });
      }

      // Timers & Particle Effects
      if (state.bannerTimer > 0) {
        state.bannerTimer -= frameDt;
        if (state.bannerTimer <= 0) document.getElementById('center-banner').style.display = 'none';
      }
      if (state.splitTimer > 0) state.splitTimer -= frameDt;
      if (state.surfaceAlertTimer > 0) state.surfaceAlertTimer -= frameDt;

      for (const car of state.cars) emitCarEffects(car, frameDt);
      renderer.updateParticles(frameDt);
      A.updateCarSound(state.player1, true);
      updateRaceHUD();
    }

    // Render 3D Scene (1 viewport or 2P Split-Screen!)
    if (state.player1 && state.track) {
      const ghostCar = (state.ghostSystem && state.racePhase === 'running')
        ? state.ghostSystem.sampleGhost(state.elapsed)
        : null;

      if (state.mode === 'versus' && state.player2) {
        const halfH = Math.floor(h * 0.5);
        const cam1 = P.updateCamera(state.player1, state.screen === 'racing' ? frameDt : 0.001, settings);
        const cam2 = P.updateCamera(state.player2, state.screen === 'racing' ? frameDt : 0.001, settings);
        // Top half: Player 1 (WebGL y=0 is bottom!)
        renderer.renderViewport({ x: 0, y: halfH, w, h: h - halfH, ...cam1, ownerId: 'p1' }, state.cars, null);
        // Bottom half: Player 2
        renderer.renderViewport({ x: 0, y: 0, w, h: halfH, ...cam2, ownerId: 'p2' }, state.cars, null);
      } else {
        const cam1 = P.updateCamera(state.player1, state.screen === 'racing' ? frameDt : 0.001, settings);
        renderer.renderViewport({ x: 0, y: 0, w, h, ...cam1, ownerId: 'p1' }, state.cars, ghostCar);
      }
    }

    drawHudCanvas(w, h);
  }

  // Boot into live Stage 1 Red Clay Canyon attract flyover!
  loadBackgroundTrack('canyon');
  updateSetupHints();
  requestAnimationFrame(tick);
})();
