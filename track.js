// GRAVEL LINE - Procedural 3D Clothoid Track Generator & Co-Driver Pace Note Analyzer
// Spec Sections 7, 8, 12

window.GRAVEL_TRACK = (() => {
  const SAMPLE_STEP = 2.0; // 2m per sample for crisp elevation & curvature

  // Macro segment recipes per stage:
  // { len (m), k (rad/m, +right / -left), grade (dy/ds), width (8-14m), surface, feature, jumpBump }
  // Designed so tracks never self-intersect, have >=3 wide overtaking zones (12-14m),
  // clear landmarks, and exact spec lengths (3.2km, 3.0km, 3.4km, 4.0km).
  const STAGE_RECIPES = {
    // STAGE 1: 赤土の峡谷 (3200m) - Gravel primary, Big Jump & Rock Arch
    canyon: [
      { len: 180, k: 0.000, grade: 0.02, width: 13.5, surface: 'gravel', feature: 'start' }, // Overtaking zone 1
      { len: 110, k: 0.007, grade: 0.04, width: 11.0, surface: 'gravel' }, // Right 5
      { len: 90,  k: -0.011, grade: 0.03, width: 10.5, surface: 'gravel' }, // Left 4
      { len: 130, k: 0.000, grade: 0.06, width: 12.5, surface: 'gravel' }, // Uphill approach
      { len: 95,  k: 0.015, grade: 0.02, width: 10.0, surface: 'gravel' }, // Right 3
      { len: 120, k: -0.006, grade: -0.04, width: 11.0, surface: 'gravel' }, // Left 5 crest
      { len: 140, k: 0.000, grade: 0.01, width: 13.5, surface: 'asphalt_dry' }, // Canyon bridge paved overtake zone 2
      { len: 90,  k: -0.016, grade: 0.03, width: 10.0, surface: 'gravel' }, // Left 3
      { len: 85,  k: 0.020, grade: 0.01, width: 9.5, surface: 'gravel' }, // Right 2
      { len: 150, k: 0.000, grade: 0.05, width: 12.0, surface: 'gravel', feature: 'big_jump', jumpBump: 5.5 }, // BIG JUMP!
      { len: 120, k: 0.005, grade: -0.05, width: 12.5, surface: 'gravel' }, // Landing runout
      { len: 100, k: -0.014, grade: -0.02, width: 10.0, surface: 'mud' }, // Canyon creek mud!
      { len: 110, k: 0.012, grade: 0.00, width: 10.5, surface: 'mud' },
      { len: 160, k: 0.000, grade: 0.03, width: 13.0, surface: 'gravel', feature: 'rock_arch' }, // ROCK ARCH! (Overtaking zone 3)
      { len: 95,  k: -0.019, grade: 0.04, width: 9.5, surface: 'gravel' }, // Left 2
      { len: 105, k: 0.014, grade: -0.02, width: 10.5, surface: 'gravel' }, // Right 3
      { len: 130, k: -0.008, grade: -0.05, width: 11.5, surface: 'gravel' }, // Fast downhill Left 5
      { len: 110, k: 0.018, grade: -0.03, width: 9.8, surface: 'gravel' }, // Right 2
      { len: 150, k: 0.000, grade: 0.02, width: 13.5, surface: 'gravel', feature: 'rock_arch' }, // Second arch & Overtaking zone 4
      { len: 95,  k: -0.022, grade: 0.01, width: 9.2, surface: 'gravel' }, // Left 2 sharp
      { len: 115, k: 0.009, grade: 0.04, width: 11.0, surface: 'gravel' }, // Right 4
      { len: 120, k: 0.000, grade: 0.05, width: 12.0, surface: 'gravel', feature: 'jump', jumpBump: 3.4 }, // Crest jump
      { len: 100, k: -0.013, grade: -0.04, width: 10.5, surface: 'gravel' }, // Left 4
      { len: 95,  k: 0.016, grade: -0.02, width: 10.0, surface: 'gravel' }, // Right 3
      { len: 115, k: -0.007, grade: -0.03, width: 12.0, surface: 'gravel' }, // Left 5
      { len: 130, k: 0.004, grade: -0.01, width: 13.5, surface: 'asphalt_dry' }, // Final sprint overtake zone
      { len: 160, k: 0.000, grade: 0.00, width: 14.0, surface: 'gravel', feature: 'finish' }
    ],

    // STAGE 2: 霧の港町 (3000m) - Wet Asphalt & Cobblestones (modeled as wet/gravel grip mix), 90-deg corners & Drawbridge
    harbor: [
      { len: 170, k: 0.000, grade: 0.00, width: 13.5, surface: 'asphalt_wet', feature: 'start' }, // Harbor boulevard (Overtake 1)
      { len: 90,  k: 0.011, grade: 0.01, width: 11.0, surface: 'asphalt_wet' }, // Right 4
      { len: 68,  k: 0.023, grade: 0.00, width: 9.5, surface: 'asphalt_wet', feature: 'square_right' }, // 90-deg Right 2
      { len: 150, k: 0.000, grade: 0.00, width: 12.5, surface: 'asphalt_wet' }, // Container straight (Overtake 2)
      { len: 68,  k: -0.023, grade: 0.00, width: 9.5, surface: 'asphalt_wet', feature: 'square_left' }, // 90-deg Left 2
      { len: 120, k: -0.006, grade: 0.02, width: 10.5, surface: 'gravel' }, // Cobblestone quay (reduced grip)
      { len: 110, k: 0.014, grade: 0.01, width: 10.0, surface: 'gravel' }, // Cobblestone Right 3
      { len: 160, k: 0.000, grade: 0.04, width: 11.5, surface: 'asphalt_wet', feature: 'drawbridge', jumpBump: 3.6 }, // BASCULE DRAWBRIDGE!
      { len: 120, k: 0.000, grade: -0.04, width: 12.0, surface: 'asphalt_wet' }, // Bridge descent
      { len: 95,  k: -0.017, grade: 0.00, width: 9.8, surface: 'asphalt_wet' }, // Left 3
      { len: 115, k: 0.010, grade: 0.00, width: 11.0, surface: 'asphalt_dry' }, // Covered pier (dry!)
      { len: 135, k: 0.000, grade: 0.00, width: 13.5, surface: 'asphalt_dry' }, // Dry tunnel/pier overtake zone 3
      { len: 70,  k: -0.023, grade: 0.00, width: 9.2, surface: 'asphalt_wet', feature: 'square_left' }, // Exiting pier wet 90-deg Left
      { len: 130, k: 0.007, grade: 0.02, width: 11.0, surface: 'asphalt_wet' }, // Right 5
      { len: 70,  k: 0.023, grade: 0.00, width: 9.2, surface: 'asphalt_wet', feature: 'square_right' }, // 90-deg Right
      { len: 115, k: -0.012, grade: -0.02, width: 10.5, surface: 'gravel' }, // Old town cobbles Left 4
      { len: 100, k: 0.016, grade: -0.01, width: 9.8, surface: 'gravel' }, // Cobbles Right 3
      { len: 155, k: 0.000, grade: 0.00, width: 13.5, surface: 'asphalt_wet' }, // Waterfront straight (Overtake 4)
      { len: 95,  k: -0.018, grade: 0.01, width: 9.6, surface: 'asphalt_wet' }, // Left 2
      { len: 110, k: 0.012, grade: 0.01, width: 10.5, surface: 'asphalt_wet' }, // Right 4
      { len: 120, k: -0.008, grade: 0.03, width: 11.5, surface: 'asphalt_wet', feature: 'drawbridge', jumpBump: 2.8 }, // Second dock bridge
      { len: 100, k: 0.000, grade: -0.03, width: 12.0, surface: 'asphalt_wet' },
      { len: 72,  k: 0.022, grade: 0.00, width: 9.4, surface: 'asphalt_wet', feature: 'square_right' }, // Final dock chicane R
      { len: 72,  k: -0.021, grade: 0.00, width: 9.4, surface: 'asphalt_wet', feature: 'square_left' }, // Final dock chicane L
      { len: 140, k: 0.004, grade: 0.00, width: 13.0, surface: 'asphalt_wet' },
      { len: 160, k: 0.000, grade: 0.00, width: 14.0, surface: 'asphalt_wet', feature: 'finish' }
    ],

    // STAGE 3: 白樺の峠 (3400m) - Snow & Short Ice Patches, Consecutive Hairpins
    birch: [
      { len: 170, k: 0.000, grade: 0.03, width: 13.5, surface: 'snow', feature: 'start' }, // Alpine start (Overtake 1)
      { len: 115, k: -0.008, grade: 0.04, width: 11.5, surface: 'snow' }, // Left 5
      { len: 105, k: 0.013, grade: 0.04, width: 10.5, surface: 'snow' }, // Right 4
      { len: 120, k: 0.000, grade: 0.05, width: 12.5, surface: 'snow' }, // Uphill straight (Overtake 2)
      { len: 105, k: 0.027, grade: 0.03, width: 9.5, surface: 'snow', feature: 'hairpin' }, // HAIRPIN 1 Right 1!
      { len: 135, k: 0.000, grade: 0.04, width: 12.0, surface: 'snow' }, // Switchback leg
      { len: 105, k: -0.027, grade: 0.03, width: 9.5, surface: 'snow', feature: 'hairpin' }, // HAIRPIN 2 Left 1!
      { len: 130, k: 0.005, grade: 0.02, width: 11.5, surface: 'snow' },
      { len: 75,  k: 0.000, grade: 0.00, width: 11.0, surface: 'ice', feature: 'ice_patch' }, // SHORT ICE PATCH 1!
      { len: 110, k: 0.014, grade: 0.02, width: 10.5, surface: 'snow' }, // Right 3
      { len: 100, k: -0.016, grade: 0.03, width: 10.0, surface: 'snow' }, // Left 3
      { len: 145, k: 0.000, grade: 0.04, width: 13.5, surface: 'snow' }, // Summit ridge (Overtake 3)
      { len: 105, k: 0.028, grade: -0.02, width: 9.5, surface: 'snow', feature: 'hairpin' }, // HAIRPIN 3 Right 1!
      { len: 125, k: 0.000, grade: -0.04, width: 11.5, surface: 'snow' },
      { len: 105, k: -0.028, grade: -0.02, width: 9.5, surface: 'snow', feature: 'hairpin' }, // HAIRPIN 4 Left 1!
      { len: 120, k: 0.000, grade: -0.05, width: 12.0, surface: 'snow', feature: 'jump', jumpBump: 3.0 }, // Snow crest jump
      { len: 80,  k: -0.006, grade: -0.03, width: 11.0, surface: 'ice', feature: 'ice_patch' }, // SHORT ICE PATCH 2!
      { len: 115, k: 0.015, grade: -0.03, width: 10.5, surface: 'snow' }, // Right 3
      { len: 145, k: 0.000, grade: -0.04, width: 13.5, surface: 'snow' }, // Birch avenue (Overtake 4)
      { len: 105, k: -0.026, grade: -0.03, width: 9.5, surface: 'snow', feature: 'hairpin' }, // HAIRPIN 5 Left 1!
      { len: 125, k: 0.000, grade: -0.03, width: 11.5, surface: 'snow' },
      { len: 105, k: 0.026, grade: -0.03, width: 9.5, surface: 'snow', feature: 'hairpin' }, // HAIRPIN 6 Right 1!
      { len: 110, k: -0.011, grade: -0.04, width: 11.0, surface: 'snow' }, // Left 4
      { len: 70,  k: 0.000, grade: -0.02, width: 11.5, surface: 'ice', feature: 'ice_patch' }, // SHORT ICE PATCH 3!
      { len: 115, k: 0.012, grade: -0.02, width: 11.0, surface: 'snow' }, // Right 4
      { len: 130, k: -0.005, grade: -0.02, width: 13.0, surface: 'snow' },
      { len: 130, k: 0.000, grade: -0.01, width: 14.0, surface: 'snow', feature: 'finish' }
    ],

    // FINAL STAGE: 火山の高原 (4000m) - All 6 surfaces mixed, dramatic downhill!
    volcano: [
      { len: 170, k: 0.000, grade: -0.03, width: 14.0, surface: 'snow', feature: 'start' }, // High caldera snow start (Overtake 1)
      { len: 115, k: 0.011, grade: -0.04, width: 11.5, surface: 'snow' }, // Right 4
      { len: 80,  k: 0.000, grade: -0.04, width: 11.0, surface: 'ice', feature: 'ice_patch' }, // Glacial ice patch
      { len: 110, k: -0.017, grade: -0.05, width: 10.0, surface: 'snow' }, // Left 3
      { len: 140, k: 0.005, grade: -0.06, width: 12.5, surface: 'gravel' }, // Volcanic ash gravel! (Overtake 2)
      { len: 100, k: 0.021, grade: -0.04, width: 9.8, surface: 'gravel' }, // Right 2
      { len: 120, k: -0.012, grade: -0.05, width: 10.5, surface: 'gravel' }, // Left 4
      { len: 145, k: 0.000, grade: -0.03, width: 12.0, surface: 'gravel', feature: 'big_jump', jumpBump: 5.0 }, // Caldera Jump!
      { len: 120, k: -0.008, grade: -0.05, width: 11.5, surface: 'mud' }, // Geothermal mud flats!
      { len: 105, k: 0.016, grade: -0.03, width: 10.0, surface: 'mud' }, // Mud Right 3
      { len: 110, k: -0.015, grade: -0.04, width: 10.0, surface: 'mud' }, // Mud Left 3
      { len: 155, k: 0.000, grade: -0.05, width: 13.5, surface: 'asphalt_wet' }, // Steamy wet highland road (Overtake 3)
      { len: 95,  k: 0.023, grade: -0.03, width: 9.5, surface: 'asphalt_wet', feature: 'hairpin' }, // Wet Right 1-2
      { len: 135, k: -0.009, grade: -0.06, width: 11.5, surface: 'asphalt_wet' }, // Fast wet Left 4
      { len: 140, k: 0.000, grade: -0.04, width: 13.5, surface: 'asphalt_dry' }, // Dry basalt tarmac (Overtake 4)
      { len: 105, k: -0.018, grade: -0.04, width: 10.0, surface: 'asphalt_dry' }, // High-grip Left 2
      { len: 105, k: 0.019, grade: -0.03, width: 10.0, surface: 'asphalt_dry' }, // High-grip Right 2
      { len: 140, k: 0.000, grade: -0.05, width: 12.5, surface: 'gravel', feature: 'rock_arch' }, // Basalt Arch!
      { len: 105, k: -0.025, grade: -0.03, width: 9.4, surface: 'gravel', feature: 'hairpin' }, // Gravel Hairpin Left 1
      { len: 135, k: 0.006, grade: -0.05, width: 11.5, surface: 'gravel' },
      { len: 110, k: 0.015, grade: -0.04, width: 10.5, surface: 'mud' }, // Mud canyon Right 3
      { len: 125, k: -0.011, grade: -0.05, width: 11.5, surface: 'asphalt_wet' }, // Wet switch
      { len: 150, k: 0.000, grade: -0.06, width: 13.5, surface: 'asphalt_dry' }, // Fast downhill tarmac (Overtake 5)
      { len: 100, k: 0.017, grade: -0.04, width: 10.2, surface: 'asphalt_dry' }, // Right 3
      { len: 95,  k: -0.020, grade: -0.03, width: 9.8, surface: 'gravel' }, // Sudden gravel Left 2!
      { len: 130, k: 0.008, grade: -0.04, width: 11.5, surface: 'gravel', feature: 'jump', jumpBump: 3.2 }, // Final crest jump
      { len: 75,  k: 0.000, grade: -0.02, width: 11.5, surface: 'ice', feature: 'ice_patch' }, // Final surprise ice!
      { len: 105, k: 0.014, grade: -0.03, width: 11.0, surface: 'asphalt_wet' }, // Wet Right 3
      { len: 125, k: -0.009, grade: -0.03, width: 12.5, surface: 'asphalt_dry' }, // Dry Left 4
      { len: 165, k: 0.000, grade: -0.02, width: 14.0, surface: 'asphalt_dry', feature: 'finish' }
    ]
  };

  // Curvature -> Grade 1..6 (1 = sharpest hairpin, 6 = gentle sweeper)
  function curvatureToGrade(absK) {
    if (absK >= 0.024) return 1;
    if (absK >= 0.018) return 2;
    if (absK >= 0.0135) return 3;
    if (absK >= 0.0095) return 4;
    if (absK >= 0.0055) return 5;
    if (absK >= 0.0032) return 6;
    return 0; // straight
  }

  // Optimal target speed (m/s) for AI & corner guidance given curvature & surface
  function computeTargetSpeed(absK, surfaceId) {
    const surf = window.GRAVEL_DATA.SURFACES[surfaceId];
    const grip = surf ? surf.grip : 0.7;
    if (absK < 0.0025) return 58.0; // ~208 km/h straight
    // Lateral accel a_lat = v^2 * k <= grip * 15.5
    const maxLatA = (0.45 + grip * 0.85) * 15.8;
    const v = Math.sqrt(maxLatA / Math.max(absK, 0.0025));
    return Math.min(58.0, Math.max(15.0, v));
  }

  function buildTrack(stageId) {
    const stageMeta = window.GRAVEL_DATA.STAGES.find(s => s.id === stageId) || window.GRAVEL_DATA.STAGES[0];
    const recipe = STAGE_RECIPES[stageId] || STAGE_RECIPES.canyon;

    // Normalize segment lengths so total matches stageMeta.distanceKm * 1000 exactly
    const rawTotal = recipe.reduce((acc, seg) => acc + seg.len, 0);
    const targetTotal = stageMeta.distanceKm * 1000;
    const scale = targetTotal / rawTotal;

    const scaledRecipe = recipe.map(seg => ({
      ...seg,
      len: Math.round((seg.len * scale) / SAMPLE_STEP) * SAMPLE_STEP,
      k: seg.k / scale // preserve total turn angle
    }));

    // Build per-sample target arrays before clothoid smoothing
    const rawSamples = [];
    let sAccum = 0;
    const landmarks = [];
    const surfaceChanges = [];
    let prevSurf = null;

    for (let i = 0; i < scaledRecipe.length; i++) {
      const seg = scaledRecipe[i];
      const steps = Math.max(4, Math.round(seg.len / SAMPLE_STEP));
      if (prevSurf && prevSurf !== seg.surface) {
        surfaceChanges.push({ s: sAccum, from: prevSurf, to: seg.surface });
      }
      prevSurf = seg.surface;

      if (seg.feature && seg.feature !== 'start' && seg.feature !== 'finish') {
        landmarks.push({
          type: seg.feature,
          sStart: sAccum,
          sMid: sAccum + seg.len * 0.5,
          sEnd: sAccum + seg.len,
          width: seg.width
        });
      }

      for (let j = 0; j < steps; j++) {
        const t = j / steps;
        let bumpY = 0;
        if (seg.jumpBump) {
          // Asymmetric launch ramp: smooth rise to peak at t=0.45, steep drop after crest
          if (t < 0.45) {
            const u = t / 0.45;
            bumpY = seg.jumpBump * (0.5 - 0.5 * Math.cos(u * Math.PI));
          } else {
            const u = (t - 0.45) / 0.55;
            bumpY = seg.jumpBump * Math.pow(1 - u, 1.8);
          }
        }
        rawSamples.push({
          s: sAccum + j * SAMPLE_STEP,
          k: seg.k,
          grade: seg.grade,
          width: seg.width,
          surface: seg.surface,
          feature: seg.feature || null,
          bumpY
        });
      }
      sAccum += steps * SAMPLE_STEP;
    }

    const totalLen = rawSamples.length * SAMPLE_STEP;

    // Smooth curvature, grade, and width using a clothoid box filter (window ~22m)
    const smoothRadius = 6;
    const N = rawSamples.length;
    const samples = new Array(N);

    let x = 0, y = 0, z = 0;
    let heading = 0; // 0 = +Z? Let's use -Z forward, +X right: dx = sin(h), dz = -cos(h)

    // Precompute base elevation without bump first so bump is pure vertical offset
    let baseY = 120.0; // start elevated for volcanic downhill
    for (let i = 0; i < N; i++) {
      let kSum = 0, gSum = 0, wSum = 0, cnt = 0;
      for (let o = -smoothRadius; o <= smoothRadius; o++) {
        const idx = Math.max(0, Math.min(N - 1, i + o));
        const weight = 1 - Math.abs(o) / (smoothRadius + 1);
        kSum += rawSamples[idx].k * weight;
        gSum += rawSamples[idx].grade * weight;
        wSum += rawSamples[idx].width * weight;
        cnt += weight;
      }
      const k = kSum / cnt;
      const grade = gSum / cnt;
      const width = wSum / cnt;

      const fx = Math.sin(heading);
      const fz = -Math.cos(heading);
      const rx = Math.cos(heading);
      const rz = Math.sin(heading);

      const finalY = baseY + rawSamples[i].bumpY;
      // Gentle banking on gravel/snow/volcano curves
      const bankMax = stageId === 'harbor' ? 0.025 : 0.085;
      const bank = Math.max(-bankMax, Math.min(bankMax, -k * 3.8));

      samples[i] = {
        idx: i,
        s: i * SAMPLE_STEP,
        x, y: finalY, z,
        heading,
        fx, fz,
        rx, rz,
        k,
        grade,
        width,
        halfWidth: width * 0.5,
        bank,
        surface: rawSamples[i].surface,
        feature: rawSamples[i].feature,
        bumpY: rawSamples[i].bumpY,
        targetSpeed: computeTargetSpeed(Math.abs(k), rawSamples[i].surface),
        transitionAhead: false,
        nextSurface: null
      };

      // Integrate forward
      heading += k * SAMPLE_STEP;
      x += Math.sin(heading) * SAMPLE_STEP;
      z -= Math.cos(heading) * SAMPLE_STEP;
      baseY += grade * SAMPLE_STEP;
    }

    // Compute exact pitch & 3D tangent/normal per sample from actual y deltas
    for (let i = 0; i < N; i++) {
      const prev = samples[Math.max(0, i - 1)];
      const next = samples[Math.min(N - 1, i + 1)];
      const ds = Math.max(0.01, next.s - prev.s);
      const dy = next.y - prev.y;
      samples[i].pitch = Math.atan2(dy, ds);
    }

    // Backward braking envelope for AI targetSpeed so AI brakes realistically BEFORE corners!
    for (let i = N - 2; i >= 0; i--) {
      const nextV = samples[i + 1].targetSpeed;
      const surf = window.GRAVEL_DATA.SURFACES[samples[i].surface];
      const decel = (7.5 + surf.grip * 10.5); // m/s^2 braking capability
      const maxApproachV = Math.sqrt(nextV * nextV + 2 * decel * SAMPLE_STEP);
      if (samples[i].targetSpeed > maxApproachV) {
        samples[i].targetSpeed = maxApproachV;
      }
    }

    // Mark surface transitions 50m ahead (Spec Section 7)
    for (const sc of surfaceChanges) {
      const startIdx = Math.max(0, Math.floor((sc.s - 50) / SAMPLE_STEP));
      const endIdx = Math.min(N - 1, Math.floor(sc.s / SAMPLE_STEP));
      for (let i = startIdx; i <= endIdx; i++) {
        samples[i].transitionAhead = true;
        samples[i].nextSurface = sc.to;
      }
    }

    // Generate Checkpoints (evenly spaced intermediate checkpoints + finish)
    const bonusArr = stageMeta.checkpointBonus;
    const checkpoints = [];
    const numInter = bonusArr.length;
    for (let c = 0; c < numInter; c++) {
      const cpS = Math.round(((c + 1) / (numInter + 1)) * (totalLen - 160));
      checkpoints.push({
        id: c + 1,
        s: cpS,
        bonus: bonusArr[c],
        isFinish: false
      });
    }
    checkpoints.push({
      id: numInter + 1,
      s: totalLen - 60,
      bonus: 0,
      isFinish: true
    });

    // Generate Co-Driver Pace Notes from actual curvature peaks & landmarks (Spec Section 8)
    const paceNotes = [];
    let i = 15;
    while (i < N - 25) {
      const sp = samples[i];
      const absK = Math.abs(sp.k);
      const grade = curvatureToGrade(absK);
      if (grade > 0) {
        // Find extent & peak curvature of this corner
        const sign = sp.k >= 0 ? 1 : -1;
        let peakK = absK;
        let peakIdx = i;
        let endIdx = i;
        while (endIdx < N - 10 && samples[endIdx].k * sign > 0.0028) {
          if (Math.abs(samples[endIdx].k) > peakK) {
            peakK = Math.abs(samples[endIdx].k);
            peakIdx = endIdx;
          }
          endIdx++;
        }
        const cornerLen = (endIdx - i) * SAMPLE_STEP;
        if (cornerLen >= 22) {
          const peakGrade = curvatureToGrade(peakK);
          const dir = sign > 0 ? 'right' : 'left';
          const dirJp = sign > 0 ? '右' : '左';
          let extra = '';
          let extraIcon = '';
          if (peakGrade === 1) {
            extra = 'ヘアピン';
            extraIcon = 'HAIRPIN';
          } else if (samples[peakIdx].feature === 'square_right' || samples[peakIdx].feature === 'square_left') {
            extra = '直角';
            extraIcon = '90°';
          } else if (cornerLen > 120) {
            extra = 'ロング';
            extraIcon = 'LONG';
          }
          paceNotes.push({
            s: samples[i].s,
            endS: samples[endIdx].s,
            dir,
            grade: peakGrade,
            text: `${dirJp}${peakGrade}${extra ? ' ' + extra : ''}`,
            speech: `${dirJp}${peakGrade}${extra ? '、' + extra : ''}`,
            hazard: extraIcon,
            called: false
          });
        }
        i = endIdx + 6;
      } else {
        i++;
      }
    }

    // Add landmark & ice hazard callouts
    for (const lm of landmarks) {
      if (lm.type === 'big_jump' || lm.type === 'jump' || lm.type === 'drawbridge') {
        const label = lm.type === 'drawbridge' ? '跳ね橋 ジャンプ注意' : (lm.type === 'big_jump' ? '大ジャンプ！' : 'ジャンプ');
        paceNotes.push({
          s: lm.sStart + 20,
          endS: lm.sEnd,
          dir: 'jump',
          grade: 0,
          text: label,
          speech: label,
          hazard: 'JUMP',
          called: false
        });
      } else if (lm.type === 'ice_patch') {
        paceNotes.push({
          s: lm.sStart,
          endS: lm.sEnd,
          dir: 'ice',
          grade: 0,
          text: '氷 滑り注意！',
          speech: 'この先、氷、注意',
          hazard: 'ICE',
          called: false
        });
      }
    }

    paceNotes.sort((a, b) => a.s - b.s);

    // Chain consecutive pace notes that are within 90m of each other (Spec Section 8)
    for (let p = 0; p < paceNotes.length - 1; p++) {
      const cur = paceNotes[p];
      const nxt = paceNotes[p + 1];
      if (nxt.s - cur.endS < 85 && cur.dir !== 'ice' && nxt.dir !== 'ice') {
        cur.nextChain = nxt;
      }
    }

    // Compute bounding box for minimap
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < N; k++) {
      if (samples[k].x < minX) minX = samples[k].x;
      if (samples[k].x > maxX) maxX = samples[k].x;
      if (samples[k].z < minZ) minZ = samples[k].z;
      if (samples[k].z > maxZ) maxZ = samples[k].z;
    }

    return {
      stageMeta,
      samples,
      sampleStep: SAMPLE_STEP,
      length: totalLen,
      finishS: checkpoints[checkpoints.length - 1].s,
      checkpoints,
      landmarks,
      surfaceChanges,
      paceNotes,
      bounds: { minX, maxX, minZ, maxZ },

      // O(1) interpolated track query at arc-length s
      sampleAt(s) {
        const clamped = Math.max(0, Math.min(totalLen - SAMPLE_STEP - 0.001, s));
        const fIdx = clamped / SAMPLE_STEP;
        const i0 = Math.floor(fIdx);
        const i1 = Math.min(N - 1, i0 + 1);
        const t = fIdx - i0;
        const a = samples[i0];
        const b = samples[i1];
        // Angle lerp for heading
        let dh = b.heading - a.heading;
        while (dh > Math.PI) dh -= Math.PI * 2;
        while (dh < -Math.PI) dh += Math.PI * 2;
        const heading = a.heading + dh * t;
        const fx = Math.sin(heading);
        const fz = -Math.cos(heading);
        return {
          s: clamped,
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          z: a.z + (b.z - a.z) * t,
          heading,
          fx, fz,
          rx: Math.cos(heading),
          rz: Math.sin(heading),
          pitch: a.pitch + (b.pitch - a.pitch) * t,
          bank: a.bank + (b.bank - a.bank) * t,
          k: a.k + (b.k - a.k) * t,
          width: a.width + (b.width - a.width) * t,
          halfWidth: (a.width + (b.width - a.width) * t) * 0.5,
          surface: t < 0.5 ? a.surface : b.surface,
          targetSpeed: a.targetSpeed + (b.targetSpeed - a.targetSpeed) * t,
          transitionAhead: a.transitionAhead,
          nextSurface: a.nextSurface
        };
      },

      // Project world (wx, wz) onto nearest track s around hintS
      project(wx, wz, hintS) {
        const centerIdx = Math.max(0, Math.min(N - 1, Math.round(hintS / SAMPLE_STEP)));
        const searchWin = 35; // +-70m window around current s
        const startI = Math.max(0, centerIdx - searchWin);
        const endI = Math.min(N - 1, centerIdx + searchWin);
        let bestI = centerIdx;
        let bestD2 = Infinity;
        for (let idx = startI; idx <= endI; idx++) {
          const sp = samples[idx];
          const dx = wx - sp.x;
          const dz = wz - sp.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestI = idx;
          }
        }
        // Refine sub-sample along tangent
        const sp = samples[bestI];
        const dx = wx - sp.x;
        const dz = wz - sp.z;
        const along = dx * sp.fx + dz * sp.fz;
        const refinedS = Math.max(0, Math.min(totalLen - SAMPLE_STEP - 0.01, sp.s + along));
        const q = this.sampleAt(refinedS);
        const rdx = wx - q.x;
        const rdz = wz - q.z;
        const lateral = rdx * q.rx + rdz * q.rz;
        return { s: refinedS, lateral, sample: q };
      }
    };
  }

  return { buildTrack, curvatureToGrade };
})();
