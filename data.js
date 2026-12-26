// GRAVEL LINE - Game Configuration & Data Tables (Runtime Tunable)
// Spec Sections 5, 6, 7, 8, 11, 12

window.GRAVEL_DATA = (() => {
  const SURFACES = {
    asphalt_dry: {
      id: 'asphalt_dry',
      name: '舗装(乾)',
      shortName: 'DRY ASPHALT',
      grip: 1.00,
      accel: 1.00,
      brakeBonus: 1.15,
      slideSnap: 1.30,
      rollingDrag: 0.012,
      rutStability: 0.0,
      color: '#464b54',
      shoulderColor: '#c84232',
      particleColor: [0.85, 0.87, 0.90],
      particleRate: 0.5,
      skidColor: [0.08, 0.08, 0.09, 0.72],
      soundType: 'asphalt',
      badgeColor: '#64748b'
    },
    asphalt_wet: {
      id: 'asphalt_wet',
      name: '舗装(濡)',
      shortName: 'WET ASPHALT',
      grip: 0.80,
      accel: 0.95,
      brakeBonus: 0.78,
      slideSnap: 1.05,
      rollingDrag: 0.016,
      rutStability: 0.0,
      color: '#2e3846',
      shoulderColor: '#e2a829',
      particleColor: [0.78, 0.88, 0.98],
      particleRate: 1.15,
      skidColor: [0.12, 0.16, 0.22, 0.45],
      soundType: 'wet',
      badgeColor: '#0284c7'
    },
    gravel: {
      id: 'gravel',
      name: '砂利',
      shortName: 'GRAVEL',
      grip: 0.65,
      accel: 0.90,
      brakeBonus: 0.82,
      slideSnap: 0.78,
      rollingDrag: 0.024,
      rutStability: 0.05,
      color: '#b8683a',
      shoulderColor: '#d98a4e',
      particleColor: [0.84, 0.54, 0.34],
      particleRate: 1.45,
      skidColor: [0.45, 0.23, 0.12, 0.62],
      soundType: 'gravel',
      badgeColor: '#d97706'
    },
    mud: {
      id: 'mud',
      name: '泥',
      shortName: 'MUD',
      grip: 0.50,
      accel: 0.80,
      brakeBonus: 0.72,
      slideSnap: 0.72,
      rollingDrag: 0.036,
      rutStability: 0.35, // 轍に沿うと安定する
      color: '#5a402c',
      shoulderColor: '#7a5a3a',
      particleColor: [0.38, 0.26, 0.16],
      particleRate: 1.35,
      skidColor: [0.22, 0.14, 0.08, 0.78],
      soundType: 'mud',
      badgeColor: '#78350f'
    },
    snow: {
      id: 'snow',
      name: '雪',
      shortName: 'SNOW',
      grip: 0.40,
      accel: 0.75,
      brakeBonus: 0.62,
      slideSnap: 0.68,
      rollingDrag: 0.030,
      rutStability: 0.10,
      color: '#dde8f2',
      shoulderColor: '#f5faff',
      particleColor: [0.95, 0.98, 1.0],
      particleRate: 1.4,
      skidColor: [0.58, 0.68, 0.78, 0.55],
      soundType: 'snow',
      badgeColor: '#38bdf8'
    },
    ice: {
      id: 'ice',
      name: '氷',
      shortName: 'ICE',
      grip: 0.20,
      accel: 0.60,
      brakeBonus: 0.42,
      slideSnap: 0.55,
      rollingDrag: 0.010,
      rutStability: 0.0,
      color: '#93d5f6',
      shoulderColor: '#c2e9fb',
      particleColor: [0.85, 0.96, 1.0],
      particleRate: 0.6,
      skidColor: [0.75, 0.92, 1.0, 0.45],
      soundType: 'ice',
      badgeColor: '#06b6d4'
    }
  };

  // Tire choice multipliers per surface
  const TIRES = {
    tarmac: {
      id: 'tarmac',
      name: '舗装タイヤ',
      desc: '乾/濡舗装で高グリップ・悪路は滑りやすい',
      mult: { asphalt_dry: 1.12, asphalt_wet: 1.08, gravel: 0.84, mud: 0.78, snow: 0.72, ice: 0.72 }
    },
    gravel: {
      id: 'gravel',
      name: '未舗装タイヤ',
      desc: '砂利・泥に最適でオールラウンドに安定',
      mult: { asphalt_dry: 0.95, asphalt_wet: 0.97, gravel: 1.12, mud: 1.14, snow: 0.96, ice: 0.90 }
    },
    snow: {
      id: 'snow',
      name: '雪タイヤ',
      desc: '雪・氷の制動とトラクションを大幅強化',
      mult: { asphalt_dry: 0.86, asphalt_wet: 0.92, gravel: 0.96, mud: 0.98, snow: 1.24, ice: 1.32 }
    }
  };

  const SUSPENSIONS = {
    soft: { id: 'soft', name: '柔', desc: 'ジャンプ着地・悪路の安定重視', stiffness: 0.82, rollFactor: 1.20, offroadBonus: 1.06, tarmacTurnBonus: 0.95 },
    medium: { id: 'medium', name: '中', desc: 'バランスの取れた標準設定', stiffness: 1.00, rollFactor: 1.00, offroadBonus: 1.00, tarmacTurnBonus: 1.00 },
    hard: { id: 'hard', name: '硬', desc: '舗装での鋭い旋回と応答性重視', stiffness: 1.24, rollFactor: 0.78, offroadBonus: 0.94, tarmacTurnBonus: 1.07 }
  };

  const GEAR_RATIOS = {
    accel: { id: 'accel', name: '加速型', desc: '低中速の立ち上がりが鋭い', topSpeedMult: 0.93, accelMult: 1.12 },
    standard: { id: 'standard', name: '標準', desc: '幅広いコースに対応するギア比', topSpeedMult: 1.00, accelMult: 1.00 },
    top: { id: 'top', name: '最高速型', desc: 'ストレートでの伸びが優秀', topSpeedMult: 1.08, accelMult: 0.91 }
  };

  // 4 Fictional Rally Cars (Spec Section 6)
  // Stats: 1-5 scale
  const VEHICLES = [
    {
      id: 'comet_r4',
      name: 'コメット R4',
      code: 'COMET R4',
      drive: '4WD',
      role: '初心者向け・抜群の安定性',
      stats: { speed: 3, accel: 4, turn: 3, stability: 5 },
      maxSpeedKmh: 196,
      enginePower: 1.02,
      turnRate: 1.00,
      stabilityFactor: 1.18,
      offroadAffinity: 1.04,
      tarmacAffinity: 1.00,
      driftBias: 0.92, // gentle drift
      bodyColor: [0.10, 0.36, 0.84],
      accentColor: [0.98, 0.82, 0.12],
      number: '04',
      enginePitchBase: 76,
      engineType: 'boxer'
    },
    {
      id: 'falke_16',
      name: 'ファルケ 16',
      code: 'FALKE 16',
      drive: 'FF',
      role: '舗装の小回り・キレのある回頭',
      stats: { speed: 3, accel: 3, turn: 5, stability: 4 },
      maxSpeedKmh: 194,
      enginePower: 0.96,
      turnRate: 1.20,
      stabilityFactor: 1.08,
      offroadAffinity: 0.95,
      tarmacAffinity: 1.12,
      driftBias: 0.86, // tight front pull
      bodyColor: [0.95, 0.96, 0.98],
      accentColor: [0.88, 0.14, 0.18],
      number: '16',
      enginePitchBase: 92,
      engineType: 'na4'
    },
    {
      id: 'bronco_gt',
      name: 'ブロンコ GT',
      code: 'BRONCO GT',
      drive: 'FR',
      role: '上級者向け・圧巻の最高速と豪快ドリフト',
      stats: { speed: 5, accel: 3, turn: 4, stability: 2 },
      maxSpeedKmh: 218,
      enginePower: 1.05,
      turnRate: 1.10,
      stabilityFactor: 0.82,
      offroadAffinity: 0.94,
      tarmacAffinity: 1.07,
      driftBias: 1.26, // lively tail out
      bodyColor: [0.94, 0.38, 0.08],
      accentColor: [0.12, 0.13, 0.16],
      number: '77',
      enginePitchBase: 64,
      engineType: 'v6'
    },
    {
      id: 'lynx_evo',
      name: 'リンクス Evo',
      code: 'LYNX EVO',
      drive: '4WD',
      role: '悪路特化・爆発的トラクション',
      stats: { speed: 4, accel: 5, turn: 3, stability: 3 },
      maxSpeedKmh: 205,
      enginePower: 1.14,
      turnRate: 1.04,
      stabilityFactor: 0.96,
      offroadAffinity: 1.13,
      tarmacAffinity: 0.98,
      driftBias: 1.08,
      bodyColor: [0.08, 0.68, 0.36],
      accentColor: [0.95, 0.96, 0.98],
      number: '22',
      enginePitchBase: 82,
      engineType: 'turbo4'
    }
  ];

  // Physics constants (Runtime tunable in Debug/Tuning Drawer)
  const PHYSICS = {
    fixedDt: 1 / 120,
    gravity: 26.0, // slightly punchier arcade gravity for dramatic jumps
    driftThresholdDeg: 12,
    stallThresholdDeg: 45,
    wallGrazeLossMin: 0.10,
    wallGrazeLossMax: 0.20,
    headOnLoss: 0.60,
    resetWaitSeconds: 3.0,
    coastSeconds: 3.0,
    startTimeSeconds: 60.0,
    lowTimeWarning: 10.0,
    ghostSampleHz: 30,
    chaseCamLag: 0.15,
    fovMin: 60,
    fovMax: 75
  };

  // AI Difficulty multipliers (Spec Section 8)
  const DIFFICULTY = {
    easy: { id: 'easy', name: '易 (EASY)', speedMult: 0.88 },
    normal: { id: 'normal', name: '普通 (NORMAL)', speedMult: 0.95 },
    hard: { id: 'hard', name: '難 (HARD)', speedMult: 1.00 }
  };

  // 4 Stages Metadata (Spec Section 7)
  const STAGES = [
    {
      id: 'canyon',
      index: 0,
      name: 'STAGE 1: 赤土の峡谷',
      shortName: '赤土の峡谷',
      subtitle: 'RED CLAY CANYON',
      distanceKm: 3.2,
      primarySurface: '砂利中心',
      highlight: '大ジャンプと岩のアーチ',
      recommendedTire: 'gravel',
      skyTop: [0.16, 0.52, 0.94],
      skyHorizon: [0.98, 0.78, 0.56],
      fogColor: [0.92, 0.72, 0.52],
      fogDensity: 0.0022,
      terrainColorA: [0.76, 0.36, 0.20],
      terrainColorB: [0.58, 0.25, 0.14],
      sunDir: [0.55, 0.72, 0.42],
      propStyle: 'canyon',
      checkpointBonus: [28, 26], // 2 intermediate checkpoints + finish
      bgmTheme: 0
    },
    {
      id: 'harbor',
      index: 1,
      name: 'STAGE 2: 霧の港町',
      shortName: '霧の港町',
      subtitle: 'MISTY HARBOR TOWN',
      distanceKm: 3.0,
      primarySurface: '濡れた舗装と石畳',
      highlight: '直角コーナーと跳ね橋',
      recommendedTire: 'tarmac',
      skyTop: [0.24, 0.42, 0.56],
      skyHorizon: [0.70, 0.80, 0.86],
      fogColor: [0.66, 0.76, 0.82],
      fogDensity: 0.0038,
      terrainColorA: [0.26, 0.34, 0.40],
      terrainColorB: [0.16, 0.28, 0.38],
      sunDir: [-0.4, 0.65, 0.6],
      propStyle: 'harbor',
      checkpointBonus: [26, 25],
      bgmTheme: 1
    },
    {
      id: 'birch',
      index: 2,
      name: 'STAGE 3: 白樺の峠',
      shortName: '白樺の峠',
      subtitle: 'BIRCH MOUNTAIN PASS',
      distanceKm: 3.4,
      primarySurface: '雪と氷',
      highlight: '連続ヘアピン',
      recommendedTire: 'snow',
      skyTop: [0.18, 0.48, 0.88],
      skyHorizon: [0.85, 0.93, 0.99],
      fogColor: [0.82, 0.90, 0.98],
      fogDensity: 0.0026,
      terrainColorA: [0.88, 0.93, 0.98],
      terrainColorB: [0.72, 0.82, 0.92],
      sunDir: [0.45, 0.68, -0.55],
      propStyle: 'birch',
      checkpointBonus: [32, 30],
      bgmTheme: 2
    },
    {
      id: 'volcano',
      index: 3,
      name: 'FINAL: 火山の高原',
      shortName: '火山の高原',
      subtitle: 'VOLCANIC HIGHLAND',
      distanceKm: 4.0,
      primarySurface: '全路面の混合',
      highlight: '路面が次々に変わる下り',
      recommendedTire: 'gravel',
      skyTop: [0.26, 0.22, 0.36],
      skyHorizon: [0.96, 0.54, 0.26],
      fogColor: [0.78, 0.48, 0.32],
      fogDensity: 0.0025,
      terrainColorA: [0.30, 0.26, 0.25],
      terrainColorB: [0.45, 0.22, 0.16],
      sunDir: [-0.6, 0.52, 0.6],
      propStyle: 'volcano',
      checkpointBonus: [34, 32, 30],
      bgmTheme: 3
    }
  ];

  // Default Key Bindings (Spec Section 4)
  const DEFAULT_KEYS = {
    left: 'ArrowLeft',
    right: 'ArrowRight',
    accel: 'ArrowUp',
    brake: 'ArrowDown',
    handbrake: 'Space',
    shiftUp: 'KeyX',
    shiftDown: 'KeyZ',
    camera: 'KeyC',
    pause: 'Escape'
  };

  // Player 2 default keys for local 2P split-screen
  const P2_KEYS = {
    left: 'KeyA',
    right: 'KeyD',
    accel: 'KeyW',
    brake: 'KeyS',
    handbrake: 'ShiftLeft',
    shiftUp: 'KeyE',
    shiftDown: 'KeyQ',
    camera: 'KeyV'
  };

  return {
    SURFACES,
    TIRES,
    SUSPENSIONS,
    GEAR_RATIOS,
    VEHICLES,
    PHYSICS,
    DIFFICULTY,
    STAGES,
    DEFAULT_KEYS,
    P2_KEYS
  };
})();
