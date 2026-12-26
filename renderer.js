// GRAVEL LINE - Zero-Dependency WebGL 3D Arcade Rally Renderer
// Spec Sections 7, 9, 10 (60fps, bright 90s arcade look, 3 cameras, particles, skidmarks, LOD, split-screen)

window.GRAVEL_RENDERER = (() => {
  // Compact 4x4 Matrix Math (Column-Major for WebGL)
  const M4 = {
    create() { return new Float32Array(16); },
    identity(out) {
      out.fill(0);
      out[0] = out[5] = out[10] = out[15] = 1;
      return out;
    },
    perspective(out, fovyRad, aspect, near, far) {
      const f = 1.0 / Math.tan(fovyRad * 0.5);
      const nf = 1 / (near - far);
      out.fill(0);
      out[0] = f / aspect;
      out[5] = f;
      out[10] = (far + near) * nf;
      out[11] = -1;
      out[14] = (2 * far * near) * nf;
      return out;
    },
    lookAt(out, ex, ey, ez, cx, cy, cz, ux, uy, uz) {
      let zx = ex - cx, zy = ey - cy, zz = ez - cz;
      let len = Math.hypot(zx, zy, zz) || 1;
      zx /= len; zy /= len; zz /= len;
      let xx = uy * zz - uz * zy;
      let xy = uz * zx - ux * zz;
      let xz = ux * zy - uy * zx;
      len = Math.hypot(xx, xy, xz) || 1;
      xx /= len; xy /= len; xz /= len;
      const yx = zy * xz - zz * xy;
      const yy = zz * xx - zx * xz;
      const yz = zx * xy - zy * xx;
      out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
      out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
      out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
      out[12] = -(xx * ex + xy * ey + xz * ez);
      out[13] = -(yx * ex + yy * ey + yz * ez);
      out[14] = -(zx * ex + zy * ey + zz * ez);
      out[15] = 1;
      return out;
    },
    multiply(out, a, b) {
      const r = new Float32Array(16);
      for (let c = 0; c < 4; c++) {
        for (let row = 0; row < 4; row++) {
          r[c * 4 + row] =
            a[0 * 4 + row] * b[c * 4 + 0] +
            a[1 * 4 + row] * b[c * 4 + 1] +
            a[2 * 4 + row] * b[c * 4 + 2] +
            a[3 * 4 + row] * b[c * 4 + 3];
        }
      }
      out.set(r);
      return out;
    },
    // Compose transform: T(x,y,z) * Ry(yaw) * Rx(pitch) * Rz(roll) * S(sx,sy,sz)
    fromTRS(out, x, y, z, yaw, pitch, roll, sx = 1, sy = 1, sz = 1) {
      const cy = Math.cos(yaw), syaw = Math.sin(yaw);
      const cp = Math.cos(pitch), sp = Math.sin(pitch);
      const cr = Math.cos(roll), sr = Math.sin(roll);
      // Forward is (sin(yaw), 0, -cos(yaw)) so yaw=0 looks along -Z, positive yaw turns right (+X)
      // Right-handed rotation around Y by -yaw gives local -Z -> (sin(yaw), 0, -cos(yaw))
      const cy2 = cy, sy2 = -syaw;
      // R = Ry(-yaw) * Rx(pitch) * Rz(roll)
      const m00 = cy2 * cr + sy2 * sp * sr;
      const m01 = cp * sr;
      const m02 = -sy2 * cr + cy2 * sp * sr;
      const m10 = -cy2 * sr + sy2 * sp * cr;
      const m11 = cp * cr;
      const m12 = sy2 * sr + cy2 * sp * cr;
      const m20 = sy2 * cp;
      const m21 = -sp;
      const m22 = cy2 * cp;

      out[0] = m00 * sx; out[1] = m01 * sx; out[2] = m02 * sx; out[3] = 0;
      out[4] = m10 * sy; out[5] = m11 * sy; out[6] = m12 * sy; out[7] = 0;
      out[8] = m20 * sz; out[9] = m21 * sz; out[10] = m22 * sz; out[11] = 0;
      out[12] = x; out[13] = y; out[14] = z; out[15] = 1;
      return out;
    }
  };

  const SURFACE_INDEX = {
    asphalt_dry: 0,
    asphalt_wet: 1,
    gravel: 2,
    mud: 3,
    snow: 4,
    ice: 5
  };

  // Create procedural 6-band road surface texture atlas (1024x256 POT for WebGL 1.0 mipmap + REPEAT!)
  function createRoadAtlasCanvas() {
    const bandW = 128;
    const h = 256;
    const w = 1024; // Power of 2 (8 slots of 128px; slots 0..5 hold the 6 surfaces)
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    // Deterministic pseudo-random
    let seed = 1337;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

    const drawBand = (idx, fn) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(idx * bandW, 0, bandW, h);
      ctx.clip();
      ctx.translate(idx * bandW, 0);
      fn(bandW, h);
      ctx.restore();
    };

    // 0: Dry Asphalt
    drawBand(0, (bw, bh) => {
      ctx.fillStyle = '#3f454e';
      ctx.fillRect(0, 0, bw, bh);
      for (let i = 0; i < 1600; i++) {
        const v = 50 + Math.floor(rand() * 32);
        ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
        ctx.fillRect(rand() * bw, rand() * bh, 2, 2);
      }
      // Subtle wheel polish tracks
      ctx.fillStyle = 'rgba(20,22,28,0.22)';
      ctx.fillRect(bw * 0.24, 0, bw * 0.16, bh);
      ctx.fillRect(bw * 0.60, 0, bw * 0.16, bh);
      // Crisp white edge lines
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(6, 0, 5, bh);
      ctx.fillRect(bw - 11, 0, 5, bh);
      // Dashed yellow center line
      ctx.fillStyle = '#facc15';
      ctx.fillRect(bw * 0.5 - 2, 16, 4, 96);
      ctx.fillRect(bw * 0.5 - 2, 144, 4, 96);
    });

    // 1: Wet Asphalt (darker reflective streaks + puddle sheen)
    drawBand(1, (bw, bh) => {
      ctx.fillStyle = '#252f3d';
      ctx.fillRect(0, 0, bw, bh);
      for (let i = 0; i < 1200; i++) {
        const v = 30 + Math.floor(rand() * 34);
        ctx.fillStyle = `rgb(${v},${v + 10},${v + 22})`;
        ctx.fillRect(rand() * bw, rand() * bh, 2, 4);
      }
      // Reflective specular puddles
      const grad = ctx.createLinearGradient(0, 0, bw, 0);
      grad.addColorStop(0.0, 'rgba(130,180,225,0.0)');
      grad.addColorStop(0.28, 'rgba(145,195,235,0.25)');
      grad.addColorStop(0.50, 'rgba(90,130,170,0.06)');
      grad.addColorStop(0.72, 'rgba(155,205,245,0.28)');
      grad.addColorStop(1.0, 'rgba(130,180,225,0.0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, bw, bh);
      // Bright yellow edge stripes
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(6, 0, 5, bh);
      ctx.fillRect(bw - 11, 0, 5, bh);
      // White dashed center
      ctx.fillStyle = 'rgba(226,232,240,0.85)';
      ctx.fillRect(bw * 0.5 - 2, 20, 4, 88);
      ctx.fillRect(bw * 0.5 - 2, 148, 4, 88);
    });

    // 2: Gravel (bright red-ochre rally dirt + darker racing groove)
    drawBand(2, (bw, bh) => {
      ctx.fillStyle = '#bd6c3a';
      ctx.fillRect(0, 0, bw, bh);
      // Lighter gravel edges
      ctx.fillStyle = '#d4864f';
      ctx.fillRect(0, 0, 16, bh);
      ctx.fillRect(bw - 16, 0, 16, bh);
      // Darker compacted tire groove
      ctx.fillStyle = 'rgba(120,56,24,0.34)';
      ctx.fillRect(bw * 0.22, 0, bw * 0.18, bh);
      ctx.fillRect(bw * 0.60, 0, bw * 0.18, bh);
      for (let i = 0; i < 2400; i++) {
        const d = rand();
        ctx.fillStyle = d > 0.5 ? 'rgba(245,185,120,0.45)' : 'rgba(95,42,18,0.45)';
        ctx.fillRect(rand() * bw, rand() * bh, 2 + rand() * 2, 2 + rand() * 2);
      }
      // Subtle center crown
      ctx.fillStyle = 'rgba(235,165,105,0.3)';
      ctx.fillRect(bw * 0.45, 0, bw * 0.10, bh);
    });

    // 3: Mud (deep rich brown + visible glossy ruts)
    drawBand(3, (bw, bh) => {
      ctx.fillStyle = '#5a3f28';
      ctx.fillRect(0, 0, bw, bh);
      // Deep wheel ruts (prominent visual cue for mud rut stability!)
      ctx.fillStyle = '#362314';
      ctx.fillRect(bw * 0.22, 0, bw * 0.17, bh);
      ctx.fillRect(bw * 0.61, 0, bw * 0.17, bh);
      // Shiny wet edges inside ruts
      ctx.fillStyle = 'rgba(160,130,100,0.35)';
      ctx.fillRect(bw * 0.27, 0, 5, bh);
      ctx.fillRect(bw * 0.66, 0, 5, bh);
      for (let i = 0; i < 1800; i++) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(42,26,14,0.55)' : 'rgba(130,96,64,0.4)';
        ctx.fillRect(rand() * bw, rand() * bh, 3, 4);
      }
    });

    // 4: Snow (bright white-blue packed rally snow + tire grooves)
    drawBand(4, (bw, bh) => {
      ctx.fillStyle = '#e6f0f9';
      ctx.fillRect(0, 0, bw, bh);
      // Snowbanks on edges
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, 14, bh);
      ctx.fillRect(bw - 14, 0, 14, bh);
      // Pale slate-blue tire tracks
      ctx.fillStyle = 'rgba(135,168,200,0.42)';
      ctx.fillRect(bw * 0.23, 0, bw * 0.16, bh);
      ctx.fillRect(bw * 0.61, 0, bw * 0.16, bh);
      for (let i = 0; i < 1500; i++) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.6)' : 'rgba(170,198,224,0.45)';
        ctx.fillRect(rand() * bw, rand() * bh, 3, 3);
      }
    });

    // 5: Ice (gleaming cyan/blue glassy ice with crisp white cracks)
    drawBand(5, (bw, bh) => {
      const grad = ctx.createLinearGradient(0, 0, bw, bh);
      grad.addColorStop(0, '#72c8f2');
      grad.addColorStop(0.5, '#a8e4fc');
      grad.addColorStop(1, '#5bb6e8');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, bw, bh);
      // Crystalline cracks
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 18; i++) {
        ctx.beginPath();
        const sx = rand() * bw, sy = rand() * bh;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + (rand() - 0.5) * 44, sy + (rand() - 0.5) * 60);
        ctx.stroke();
      }
      // Bright cyan danger edge lines
      ctx.fillStyle = '#e0f7ff';
      ctx.fillRect(4, 0, 6, bh);
      ctx.fillRect(bw - 10, 0, 6, bh);
    });

    return canvas;
  }

  // Create 1024x1024 Power-of-Two Procedural Automotive Livery & Detail Texture Atlas per Vehicle
  // Q0 (0..512, 0..512): Top Deck (Hood, Roof, Trunk, Seams, Hood Pins, Vents, Numbers)
  // Q1 (0..512, 512..1024): Side Profile Livery (WRC Stripes, Door Seams, Handles, Fender Gills, # Plate)
  // Q2 (512..1024, 0..512): Front Fascia (Honeycomb Grille, Intercooler, Projector Lights) + Windshield Sunstrip/Wipers
  // Q3 (512..1024, 512..1024): Rear Fascia (LED Tail Lights, Plate, Emblem) + Carbon Fiber Weave + Rally Tire Tread
  function createCarAtlasCanvas(vehicle) {
    const S = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d');

    const toCss = (rgb, mul = 1) => `rgb(${Math.min(255, Math.round(rgb[0] * 255 * mul))},${Math.min(255, Math.round(rgb[1] * 255 * mul))},${Math.min(255, Math.round(rgb[2] * 255 * mul))})`;
    const bodyCss = toCss(vehicle.bodyColor);
    const bodyDarkCss = toCss(vehicle.bodyColor, 0.72);
    const bodyLightCss = toCss(vehicle.bodyColor, 1.18);
    const accentCss = toCss(vehicle.accentColor);
    const id = vehicle.id;
    const num = vehicle.number || '04';

    // Deterministic metallic flake noise helper
    let seed = (num.charCodeAt(0) * 97 + id.charCodeAt(0) * 31) % 10000 + 13;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

    const drawCarbonPattern = (x, y, w, h, cell = 8) => {
      ctx.fillStyle = '#181a1f';
      ctx.fillRect(x, y, w, h);
      for (let py = y; py < y + h; py += cell) {
        for (let px = x; px < x + w; px += cell) {
          const shift = ((Math.floor((py - y) / cell)) % 2) * (cell * 0.5);
          ctx.fillStyle = '#262932';
          ctx.fillRect(px + shift * 0.5, py, cell * 0.5, cell * 0.5);
          ctx.fillStyle = '#101216';
          ctx.fillRect(px, py + cell * 0.5, cell * 0.5, cell * 0.5);
          ctx.fillStyle = '#313642';
          ctx.fillRect(px + cell * 0.5, py + cell * 0.5, cell * 0.4, cell * 0.4);
        }
      }
    };

    const drawMetallicFlakes = (x, y, w, h, count) => {
      for (let i = 0; i < count; i++) {
        ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.065)' : 'rgba(0,0,0,0.05)';
        ctx.fillRect(x + rand() * w, y + rand() * h, 2, 2);
      }
    };

    // ==================== Q0: TOP DECK (HOOD, ROOF, TRUNK) [0..512, 0..512] ====================
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, 512, 512); ctx.clip();
    const topGrad = ctx.createLinearGradient(0, 0, 512, 0);
    topGrad.addColorStop(0, bodyDarkCss);
    topGrad.addColorStop(0.18, bodyCss);
    topGrad.addColorStop(0.50, bodyLightCss);
    topGrad.addColorStop(0.82, bodyCss);
    topGrad.addColorStop(1, bodyDarkCss);
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, 512, 512);
    drawMetallicFlakes(0, 0, 512, 512, 2800);

    // Custom Top Livery per Vehicle
    if (id === 'comet_r4') {
      // Iconic sweeping gold/yellow rally hood & roof racing graphic
      ctx.fillStyle = accentCss;
      ctx.beginPath();
      ctx.moveTo(188, 0); ctx.lineTo(324, 0); ctx.lineTo(286, 178); ctx.lineTo(226, 178);
      ctx.closePath(); ctx.fill();
      // Dynamic side hood flashes
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillRect(172, 10, 8, 165);
      ctx.fillRect(332, 10, 8, 165);
      // Twin slatted hood heat-extractor vents
      for (const vx of [118, 354]) {
        ctx.fillStyle = '#14171d';
        ctx.fillRect(vx, 72, 40, 68);
        ctx.fillStyle = '#333a47';
        for (let sl = 0; sl < 5; sl++) ctx.fillRect(vx + 4, 78 + sl * 12, 32, 4);
      }
    } else if (id === 'falke_16') {
      // European rally kit-car asymmetric crimson & graphite racing stripes
      ctx.fillStyle = accentCss;
      ctx.fillRect(216, 0, 54, 512);
      ctx.fillStyle = '#1e242d';
      ctx.fillRect(276, 0, 22, 512);
      ctx.fillStyle = accentCss;
      ctx.fillRect(198, 0, 10, 512);
      // Hood louver vents
      for (const vx of [116, 352]) {
        ctx.fillStyle = '#1c2028';
        ctx.fillRect(vx, 82, 44, 56);
        ctx.fillStyle = '#475569';
        for (let sl = 0; sl < 4; sl++) ctx.fillRect(vx + 5, 88 + sl * 12, 34, 4);
      }
    } else if (id === 'bronco_gt') {
      // Classic wide twin matte-black GT stripes with silver pinstripes
      ctx.fillStyle = '#14161a';
      ctx.fillRect(194, 0, 54, 512);
      ctx.fillRect(264, 0, 54, 512);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(184, 0, 5, 512);
      ctx.fillRect(323, 0, 5, 512);
      // Center power-bulge louver
      ctx.fillStyle = '#0d0f12';
      ctx.fillRect(228, 70, 56, 76);
      ctx.fillStyle = '#383e4a';
      for (let sl = 0; sl < 6; sl++) ctx.fillRect(234, 76 + sl * 11, 44, 4);
    } else {
      // Lynx Evo: full woven carbon-fiber center hood & aggressive triple cooling vents!
      drawCarbonPattern(148, 8, 216, 178, 8);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(142, 8, 6, 178);
      ctx.fillRect(364, 8, 6, 178);
      // Triple Evo vents
      ctx.fillStyle = '#090b0e';
      ctx.fillRect(212, 54, 88, 42);
      ctx.fillRect(164, 108, 44, 34);
      ctx.fillRect(304, 108, 44, 34);
      ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2;
      ctx.strokeRect(212, 54, 88, 42);
    }

    // Realistic Hood Shut-Lines & Chrome Hood Pins
    ctx.strokeStyle = 'rgba(0,0,0,0.58)'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(86, 12); ctx.lineTo(74, 188); ctx.lineTo(438, 188); ctx.lineTo(426, 12);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 1.5;
    ctx.strokeRect(77, 14, 358, 172);
    // Hood pins
    for (const px of [122, 390]) {
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath(); ctx.arc(px, 34, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#334155';
      ctx.beginPath(); ctx.arc(px, 34, 2.5, 0, Math.PI * 2); ctx.fill();
    }

    // Hood Motorsport Number & Brand Banner
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(204, 122, 104, 52);
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(204, 122, 104, 14);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('GRAVEL LINE', 256, 133);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 30px sans-serif';
    ctx.fillText(num, 256, 166);

    // Roof Panel Area (v: 0.42..0.72 -> y: 215..368) with giant roof number & flag
    ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 2.5;
    ctx.strokeRect(98, 215, 316, 152);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(194, 246, 124, 90);
    ctx.fillStyle = accentCss;
    ctx.fillRect(194, 246, 124, 16);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 54px sans-serif';
    ctx.fillText(num, 256, 322);

    // Trunk Deck Shut-Lines & Sponsor Decal (y: 388..496)
    ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 3;
    ctx.strokeRect(94, 392, 324, 98);
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.font = '900 italic 18px sans-serif';
    ctx.fillText(vehicle.code, 256, 444);
    ctx.fillStyle = accentCss;
    ctx.font = 'bold 12px sans-serif';
    ctx.fillText(`${vehicle.drive} · RALLY SPEC`, 256, 464);

    // Tiny Pure White Swatch at bottom-right corner of Q0 (u=0.49, v=0.49) for pure vertex-colored hardware
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(488, 488, 24, 24);
    ctx.restore();

    // ==================== Q1: SIDE PROFILE LIVERY [0..512, 512..1024] ====================
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 512, 512, 512); ctx.clip();
    ctx.translate(0, 512);

    // Sculpted side-body vertical gradient (lighter shoulder crease, richer mid-door, darker lower sill)
    const sideGrad = ctx.createLinearGradient(0, 0, 0, 512);
    sideGrad.addColorStop(0.00, bodyLightCss);
    sideGrad.addColorStop(0.28, bodyCss);
    sideGrad.addColorStop(0.54, bodyLightCss);
    sideGrad.addColorStop(0.78, bodyDarkCss);
    sideGrad.addColorStop(1.00, '#181a20');
    ctx.fillStyle = sideGrad;
    ctx.fillRect(0, 0, 512, 512);
    drawMetallicFlakes(0, 0, 512, 440, 2600);

    // Carbon-fiber lower rocker panel skirt
    drawCarbonPattern(0, 434, 512, 78, 8);

    // Sweeping Custom Side WRC Livery per Vehicle
    if (id === 'comet_r4') {
      // Sweeping yellow/gold WRC swoosh & star/comet streak
      ctx.fillStyle = accentCss;
      ctx.beginPath();
      ctx.moveTo(20, 320); ctx.lineTo(490, 140); ctx.lineTo(504, 218); ctx.lineTo(28, 378);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.beginPath();
      ctx.moveTo(40, 386); ctx.lineTo(495, 228); ctx.lineTo(498, 250); ctx.lineTo(44, 404);
      ctx.closePath(); ctx.fill();
    } else if (id === 'falke_16') {
      // Bold crimson & charcoal diagonal European kit-car blocks
      ctx.fillStyle = accentCss;
      ctx.beginPath();
      ctx.moveTo(0, 280); ctx.lineTo(240, 120); ctx.lineTo(340, 120); ctx.lineTo(90, 420); ctx.lineTo(0, 420);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.moveTo(310, 434); ctx.lineTo(440, 140); ctx.lineTo(512, 140); ctx.lineTo(512, 434);
      ctx.closePath(); ctx.fill();
    } else if (id === 'bronco_gt') {
      // Sleek matte-black lower motorsport band + crisp pinstripe
      ctx.fillStyle = '#14161a';
      ctx.fillRect(0, 320, 512, 114);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(0, 306, 512, 10);
      ctx.fillStyle = '#facc15';
      ctx.fillRect(0, 292, 512, 6);
    } else {
      // Lynx Evo: sharp jagged titanium/white rally claw stripes!
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.moveTo(30, 360); ctx.lineTo(220, 150); ctx.lineTo(290, 150); ctx.lineTo(120, 420);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.moveTo(140, 420); ctx.lineTo(310, 150); ctx.lineTo(385, 150); ctx.lineTo(230, 420);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#a3e635';
      ctx.fillRect(0, 418, 512, 16);
    }

    // Crisp Door Shut-Lines, Fender Seam, Fuel Cap & Door Handles!
    ctx.strokeStyle = 'rgba(0,0,0,0.62)'; ctx.lineWidth = 3.5;
    // Front fender vertical seam
    ctx.beginPath(); ctx.moveTo(168, 20); ctx.lineTo(164, 430); ctx.stroke();
    // Main door center seam
    ctx.beginPath(); ctx.moveTo(286, 20); ctx.lineTo(286, 430); ctx.stroke();
    // Rear door/quarter seam
    ctx.beginPath(); ctx.moveTo(368, 30); ctx.lineTo(356, 430); ctx.stroke();
    // Side character crease highlight
    ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(20, 146); ctx.lineTo(492, 126); ctx.stroke();

    // Recessed Door Handles
    for (const hx of [246, 332]) {
      ctx.fillStyle = '#0f131a';
      ctx.fillRect(hx, 96, 30, 16);
      ctx.fillStyle = '#475569';
      ctx.fillRect(hx + 3, 100, 24, 7);
    }
    // Fuel Filler Cap on Rear Quarter
    ctx.strokeStyle = 'rgba(0,0,0,0.65)'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(412, 128, 18, 0, Math.PI * 2); ctx.stroke();
    // Front Fender Cooling Vent Gills
    ctx.fillStyle = '#0f1217';
    ctx.fillRect(126, 206, 30, 74);
    ctx.fillStyle = '#475569';
    for (let g = 0; g < 4; g++) ctx.fillRect(130, 214 + g * 16, 22, 6);

    // Crisp White Rally Door Number Plate (#04 / #16 / #77 / #22)
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(184, 152, 96, 118);
    ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 3;
    ctx.strokeRect(184, 152, 96, 118);
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(184, 152, 96, 24);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('GRAVEL LINE', 232, 168);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 54px sans-serif';
    ctx.fillText(num, 232, 244);

    // Sponsor Decals along lower door & rear fender
    ctx.fillStyle = '#ffffff';
    ctx.font = '900 italic 22px sans-serif'; ctx.textAlign = 'left';
    ctx.fillText(vehicle.code, 298, 222);
    ctx.fillStyle = '#facc15';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText('GRIP PRO · APEX OIL', 298, 248);
    ctx.fillStyle = 'rgba(255,255,255,0.88)';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText('KAI TURBO', 38, 240);
    ctx.restore();

    // ==================== Q2: FRONT FASCIA (top) & WINDSHIELD GLASS (bottom) [512..1024, 0..512] ====================
    ctx.save();
    ctx.beginPath(); ctx.rect(512, 0, 512, 512); ctx.clip();
    ctx.translate(512, 0);

    // Q2-Top (0..256): Front Bumper, Honeycomb Grille, Finned Intercooler, Projector Headlights, Tow Strap
    ctx.fillStyle = bodyCss;
    ctx.fillRect(0, 0, 512, 256);
    drawMetallicFlakes(0, 0, 512, 256, 1000);

    // Upper Honeycomb Radiator Grille (center)
    ctx.fillStyle = '#0d1015';
    ctx.fillRect(156, 46, 200, 62);
    ctx.strokeStyle = '#2d3544'; ctx.lineWidth = 2;
    for (let gy = 52; gy < 104; gy += 10) {
      for (let gx = 162; gx < 350; gx += 14) {
        const ox = ((gy / 10) % 2) * 7;
        ctx.strokeRect(gx + ox, gy, 10, 8);
      }
    }
    // Accent Grille Trim & Manufacturer Emblem
    ctx.fillStyle = accentCss;
    ctx.fillRect(156, 74, 200, 7);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(236, 62, 40, 30);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 16px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText('GL', 256, 83);

    // Lower Bumper Air Dam & Finned Aluminum Front-Mount Intercooler!
    ctx.fillStyle = '#090b0f';
    ctx.fillRect(108, 134, 296, 92);
    const icGrad = ctx.createLinearGradient(124, 146, 388, 214);
    icGrad.addColorStop(0, '#94a3b8'); icGrad.addColorStop(0.5, '#e2e8f0'); icGrad.addColorStop(1, '#64748b');
    ctx.fillStyle = icGrad;
    ctx.fillRect(126, 146, 260, 68);
    ctx.fillStyle = 'rgba(15,23,42,0.45)';
    for (let fy = 152; fy < 212; fy += 7) ctx.fillRect(126, fy, 260, 2);
    ctx.fillStyle = 'rgba(15,23,42,0.72)';
    ctx.font = '900 italic 22px sans-serif';
    ctx.fillText('GRAVEL', 256, 188);

    // Detailed Multi-Lens Projector Headlights (Left & Right)
    for (const side of [0, 1]) {
      const hx = side === 0 ? 22 : 374;
      ctx.fillStyle = '#11161f';
      ctx.fillRect(hx, 38, 116, 72);
      ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 3;
      ctx.strokeRect(hx + 2, 40, 112, 68);
      // Projector lens rings
      for (const cx of [hx + 38, hx + 78]) {
        const lg = ctx.createRadialGradient(cx, 74, 3, cx, 74, 22);
        lg.addColorStop(0, '#ffffff');
        lg.addColorStop(0.55, '#fef3c7');
        lg.addColorStop(0.85, '#64748b');
        lg.addColorStop(1, '#1e293b');
        ctx.fillStyle = lg;
        ctx.beginPath(); ctx.arc(cx, 74, 20, 0, Math.PI * 2); ctx.fill();
      }
      // Crisp LED DRL eyebrow
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(hx + 8, 44, 100, 6);
      // Amber turn signal corner
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(side === 0 ? hx + 4 : hx + 96, 56, 16, 44);
      // Bumper fog lamps
      ctx.fillStyle = '#fef08a';
      ctx.beginPath(); ctx.arc(side === 0 ? 64 : 448, 178, 22, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 4; ctx.stroke();
    }
    // Red Rally Tow Strap & Small Front Plate
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(408, 212, 22, 30);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(206, 114, 100, 26);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 15px sans-serif';
    ctx.fillText(`GRL-${num}`, 256, 132);

    // Q2-Bottom (256..512): Tinted Automotive Glass + Windshield Sunstrip + Ceramic Frit + Wipers
    const glassGrad = ctx.createLinearGradient(0, 256, 0, 512);
    glassGrad.addColorStop(0, '#0f1b2b');
    glassGrad.addColorStop(0.45, '#192b40');
    glassGrad.addColorStop(1, '#0b121c');
    ctx.fillStyle = glassGrad;
    ctx.fillRect(0, 256, 512, 256);
    // Black ceramic frit border
    ctx.strokeStyle = '#07090d'; ctx.lineWidth = 18;
    ctx.strokeRect(9, 265, 494, 238);
    // Bold WRC Top Windshield Sunstrip Banner!
    ctx.fillStyle = accentCss;
    ctx.fillRect(16, 272, 480, 44);
    ctx.fillStyle = (id === 'bronco_gt') ? '#ffffff' : '#0f172a';
    ctx.font = '900 italic 26px sans-serif';
    ctx.fillText('GRAVEL LINE · RALLY', 256, 304);
    // Subtle Roll-Cage Crossbars silhouette visible inside glass
    ctx.strokeStyle = 'rgba(148,163,184,0.18)'; ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(70, 320); ctx.lineTo(140, 490);
    ctx.moveTo(442, 320); ctx.lineTo(372, 490);
    ctx.stroke();
    // Windshield Wiper Blades at base
    ctx.strokeStyle = '#090b0f'; ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(110, 486); ctx.lineTo(240, 466);
    ctx.moveTo(270, 486); ctx.lineTo(400, 466);
    ctx.stroke();
    ctx.restore();

    // ==================== Q3: REAR FASCIA (top) + CARBON WEAVE (BL) + TIRE TREAD (BR) [512..1024, 512..1024] ====================
    ctx.save();
    ctx.beginPath(); ctx.rect(512, 512, 512, 512); ctx.clip();
    ctx.translate(512, 512);

    // Q3-Top (0..256): Rear Bumper, Multi-Element LED Tail Lights, Rear License Plate, Emblem
    ctx.fillStyle = bodyCss;
    ctx.fillRect(0, 0, 512, 256);
    drawMetallicFlakes(0, 0, 512, 256, 900);
    // Dark lower rear bumper / diffuser trim band
    drawCarbonPattern(0, 182, 512, 74, 8);
    // Dark recessed center license plate cove
    ctx.fillStyle = '#141820';
    ctx.fillRect(178, 86, 156, 86);
    // Crisp Rally Rear License Plate
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(194, 100, 124, 58);
    ctx.fillStyle = '#2563eb';
    ctx.fillRect(194, 100, 20, 58);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 22px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(`GRL ${num}`, 266, 138);
    // Model Badge above plate
    ctx.fillStyle = '#f8fafc';
    ctx.font = '900 italic 16px sans-serif';
    ctx.fillText(vehicle.code, 256, 56);

    // Crystal Multi-Element LED Tail Lights (Left & Right)
    for (const side of [0, 1]) {
      const tx = side === 0 ? 18 : 344;
      ctx.fillStyle = '#2a0709';
      ctx.fillRect(tx, 54, 150, 76);
      ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 4;
      ctx.strokeRect(tx, 54, 150, 76);
      // Glowing segmented crimson LED bars
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(tx + 8, 62, 134, 18);
      ctx.fillRect(tx + 8, 86, 134, 16);
      ctx.fillStyle = '#fca5a5';
      ctx.fillRect(tx + 14, 67, 122, 6);
      // Amber indicator + Crisp white reverse lens
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(side === 0 ? tx + 8 : tx + 78, 108, 64, 14);
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(side === 0 ? tx + 82 : tx + 8, 108, 60, 14);
    }

    // Q3-Bottom-Left (0..256, 256..512): High-Detail 2x2 Twill Carbon Fiber Weave
    drawCarbonPattern(0, 256, 256, 256, 8);

    // Q3-Bottom-Right (256..512, 256..512): Chunky Herringbone Rally Tire Tread Texture!
    ctx.fillStyle = '#181a1f';
    ctx.fillRect(256, 256, 256, 256);
    // Deep water/gravel evacuation grooves & angled tread lugs
    ctx.fillStyle = '#0c0d10';
    ctx.fillRect(328, 256, 12, 256);
    ctx.fillRect(428, 256, 12, 256);
    for (let ty = 256; ty < 512; ty += 24) {
      ctx.fillStyle = '#272b33';
      // Left chevron lug
      ctx.beginPath();
      ctx.moveTo(262, ty + 4); ctx.lineTo(324, ty + 14); ctx.lineTo(324, ty + 24); ctx.lineTo(262, ty + 14);
      ctx.closePath(); ctx.fill();
      // Center block
      ctx.fillRect(344, ty + 4, 80, 16);
      // Right chevron lug
      ctx.beginPath();
      ctx.moveTo(506, ty + 4); ctx.lineTo(444, ty + 14); ctx.lineTo(444, ty + 24); ctx.lineTo(506, ty + 14);
      ctx.closePath(); ctx.fill();
    }
    ctx.restore();

    return canvas;
  }

  // Geometry builder helper for batching colored triangles with normals, UVs, and optional material [gloss, metal]
  class MeshBuilder {
    constructor(textured = false, hasMat = false) {
      this.textured = textured;
      this.hasMat = hasMat;
      this.pos = [];
      this.norm = [];
      this.col = [];
      this.uv = [];
      this.mat = [];
    }
    addTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, ua = 0, va = 0, ub = 0, vb = 0, uc = 0, vc = 0, m0 = 0.85, m1 = 0.5) {
      const ux = bx - ax, uy = by - ay, uz = bz - az;
      const vx = cx - ax, vy = cy - ay, vz = cz - az;
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      this.norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
      this.col.push(r, g, b, r, g, b, r, g, b);
      if (this.textured) this.uv.push(ua, va, ub, vb, uc, vc);
      if (this.hasMat) this.mat.push(m0, m1, m0, m1, m0, m1);
    }
    addTriN(ax, ay, az, nax, nay, naz, bx, by, bz, nbx, nby, nbz, cx, cy, cz, ncx, ncy, ncz, r, g, b, m0 = 0.85, m1 = 0.5, ua = 0.492, va = 0.492) {
      this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      this.norm.push(nax, nay, naz, nbx, nby, nbz, ncx, ncy, ncz);
      this.col.push(r, g, b, r, g, b, r, g, b);
      if (this.textured) this.uv.push(ua, va, ua, va, ua, va);
      if (this.hasMat) this.mat.push(m0, m1, m0, m1, m0, m1);
    }
    addQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, u0 = 0, v0 = 0, u1 = 1, v1 = 1, m0 = 0.85, m1 = 0.5) {
      this.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, u0, v0, u1, v0, u1, v1, m0, m1);
      this.addTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, u0, v0, u1, v1, u0, v1, m0, m1);
    }
    // Smooth-shaded 2D vertex grid (rows x cols) with independent UVs and per-vertex [gloss, metal]!
    // grid[row][col] = { p:[x,y,z], c:[r,g,b]?, uv:[u,v]?, m:[gloss,metal]? }
    addSmoothGrid(grid, defCol, defMat = [0.90, 0.55], flip = false) {
      const rows = grid.length;
      const cols = grid[0].length;
      const norms = Array.from({ length: rows }, () => Array.from({ length: cols }, () => [0, 0, 0]));

      const accumTri = (r0, c0, r1, c1, r2, c2) => {
        const a = grid[r0][c0].p, b = grid[r1][c1].p, c = grid[r2][c2].p;
        const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
        const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
        const nx = uy * vz - uz * vy;
        const ny = uz * vx - ux * vz;
        const nz = ux * vy - uy * vx;
        norms[r0][c0][0] += nx; norms[r0][c0][1] += ny; norms[r0][c0][2] += nz;
        norms[r1][c1][0] += nx; norms[r1][c1][1] += ny; norms[r1][c1][2] += nz;
        norms[r2][c2][0] += nx; norms[r2][c2][1] += ny; norms[r2][c2][2] += nz;
      };

      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          if (!flip) {
            accumTri(r, c, r, c + 1, r + 1, c + 1);
            accumTri(r, c, r + 1, c + 1, r + 1, c);
          } else {
            accumTri(r, c, r + 1, c + 1, r, c + 1);
            accumTri(r, c, r + 1, c, r + 1, c + 1);
          }
        }
      }
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const n = norms[r][c];
          const l = Math.hypot(n[0], n[1], n[2]) || 1;
          n[0] /= l; n[1] /= l; n[2] /= l;
        }
      }

      const pushV = (r, c) => {
        const cell = grid[r][c];
        const n = norms[r][c];
        const col = cell.c || defCol;
        const mat = cell.m || defMat;
        const uv = cell.uv || [0.492, 0.492];
        this.pos.push(cell.p[0], cell.p[1], cell.p[2]);
        this.norm.push(n[0], n[1], n[2]);
        this.col.push(col[0], col[1], col[2]);
        if (this.textured) this.uv.push(uv[0], uv[1]);
        if (this.hasMat) this.mat.push(mat[0], mat[1]);
      };

      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < cols - 1; c++) {
          if (!flip) {
            pushV(r, c); pushV(r, c + 1); pushV(r + 1, c + 1);
            pushV(r, c); pushV(r + 1, c + 1); pushV(r + 1, c);
          } else {
            pushV(r, c); pushV(r + 1, c + 1); pushV(r, c + 1);
            pushV(r, c); pushV(r + 1, c); pushV(r + 1, c + 1);
          }
        }
      }
    }
    // Box helper: when textured=true, defaults to white swatch UV (0.492) unless custom uvRect=[u0,v0,u1,v1] is passed!
    addBox(cx, cy, cz, sx, sy, sz, r, g, b, yaw = 0, gloss = 0.5, metal = 0.2, uvRect = null) {
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const tf = (lx, ly, lz) => [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
      const p0 = tf(-hx, -hy,  hz), p1 = tf( hx, -hy,  hz), p2 = tf( hx,  hy,  hz), p3 = tf(-hx,  hy,  hz);
      const p4 = tf(-hx, -hy, -hz), p5 = tf( hx, -hy, -hz), p6 = tf( hx,  hy, -hz), p7 = tf(-hx,  hy, -hz);
      const [u0, v0, u1, v1] = uvRect || [0.490, 0.490, 0.496, 0.496];
      this.addQuad(...p0, ...p1, ...p2, ...p3, r, g, b, u0, v0, u1, v1, gloss, metal);
      this.addQuad(...p5, ...p4, ...p7, ...p6, r, g, b, u0, v0, u1, v1, gloss, metal);
      this.addQuad(...p1, ...p5, ...p6, ...p2, r * 0.94, g * 0.94, b * 0.94, u0, v0, u1, v1, gloss, metal);
      this.addQuad(...p4, ...p0, ...p3, ...p7, r * 0.94, g * 0.94, b * 0.94, u0, v0, u1, v1, gloss, metal);
      this.addQuad(...p3, ...p2, ...p6, ...p7, Math.min(1, r * 1.06), Math.min(1, g * 1.06), Math.min(1, b * 1.06), u0, v0, u1, v1, gloss, metal);
      this.addQuad(...p4, ...p5, ...p1, ...p0, r * 0.72, g * 0.72, b * 0.72, u0, v0, u1, v1, gloss, metal);
    }
    addCylZ(cx, cy, z0, z1, rad0, rad1, segs, r, g, b, gloss = 0.85, metal = 0.85) {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const ca0 = Math.cos(a0), sa0 = Math.sin(a0);
        const ca1 = Math.cos(a1), sa1 = Math.sin(a1);
        const p00 = [cx + ca0 * rad0, cy + sa0 * rad0, z0];
        const p01 = [cx + ca1 * rad0, cy + sa1 * rad0, z0];
        const p11 = [cx + ca1 * rad1, cy + sa1 * rad1, z1];
        const p10 = [cx + ca0 * rad1, cy + sa0 * rad1, z1];
        this.addTriN(...p00, ca0, sa0, 0, ...p01, ca1, sa1, 0, ...p11, ca1, sa1, 0, r, g, b, gloss, metal);
        this.addTriN(...p00, ca0, sa0, 0, ...p11, ca1, sa1, 0, ...p10, ca0, sa0, 0, r, g, b, gloss, metal);
      }
    }
    addPyramid(cx, baseY, cz, rad, height, r, g, b) {
      const top = [cx, baseY + height, cz];
      const p0 = [cx - rad, baseY, cz - rad];
      const p1 = [cx + rad, baseY, cz - rad];
      const p2 = [cx + rad, baseY, cz + rad];
      const p3 = [cx - rad, baseY, cz + rad];
      this.addTri(...p0, ...p1, ...top, r, g, b);
      this.addTri(...p1, ...p2, ...top, r * 0.9, g * 0.9, b * 0.9);
      this.addTri(...p2, ...p3, ...top, r * 0.85, g * 0.85, b * 0.85);
      this.addTri(...p3, ...p0, ...top, r * 0.95, g * 0.95, b * 0.95);
    }
    upload(gl) {
      const count = this.pos.length / 3;
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.pos), gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.norm), gl.STATIC_DRAW);

      const colBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, colBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.col), gl.STATIC_DRAW);

      let uvBuf = null;
      if (this.textured) {
        uvBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.uv), gl.STATIC_DRAW);
      }
      let matBuf = null;
      if (this.hasMat) {
        matBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, matBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.mat), gl.STATIC_DRAW);
      }
      return { count, posBuf, normBuf, colBuf, uvBuf, matBuf, textured: this.textured, hasMat: this.hasMat };
    }
  }

  // Build Realistic UV-Textured Sculpted 3D Rally Car Body Mesh (distinct real-car silhouettes + 1024x1024 WRC livery!)
  // Local coords: Front = -Z, Rear = +Z, Right = +X, Up = +Y
  function buildCarBodyMesh(gl, bodyRGB, accentRGB, simplified = false, vehicleId = 'comet_r4') {
    const mb = new MeshBuilder(true, true);
    const [br, bg, bb] = bodyRGB;
    const [ar, ag, ab] = accentRGB;
    const W = [1, 1, 1]; // Pure white vertex color so 1024x1024 texture colors render faithfully!
    const paintMat = [0.92, 0.58];
    const glassMat = [1.00, 0.90];
    const trimMat = [0.22, 0.10];
    const carbonMat = [0.42, 0.25];
    const chromeMat = [0.96, 0.92];
    const glowMat = [1.75, 0.00];
    const CARBON_UV = [0.515, 0.765, 0.735, 0.985];
    const WHITE_UV = [0.490, 0.490, 0.496, 0.496];

    const isHatch = vehicleId === 'falke_16';
    const isCoupe = vehicleId === 'bronco_gt';
    const isEvo = vehicleId === 'lynx_evo';

    // Simplified LOD mesh for distant rivals (still UV-textured with livery!)
    if (simplified) {
      const stations = [
        { z: -2.10, yBot: 0.28, yBelt: 0.58, yTop: 0.62, wBot: 0.80, wBelt: 0.86, wTop: 0.66 },
        { z: -1.10, yBot: 0.26, yBelt: 0.80, yTop: 0.84, wBot: 0.94, wBelt: 0.92, wTop: 0.72 },
        { z: -0.35, yBot: 0.26, yBelt: 0.84, yTop: 1.32, wBot: 0.94, wBelt: 0.90, wTop: 0.64 },
        { z:  0.85, yBot: 0.26, yBelt: 0.86, yTop: 1.30, wBot: 0.94, wBelt: 0.91, wTop: 0.64 },
        { z:  1.45, yBot: 0.28, yBelt: 0.90, yTop: isHatch ? 1.24 : 0.94, wBot: 0.92, wBelt: 0.91, wTop: 0.72 },
        { z:  2.05, yBot: 0.34, yBelt: 0.82, yTop: 0.86, wBot: 0.82, wBelt: 0.85, wTop: 0.66 }
      ];
      const grid = stations.map((st, idx) => {
        const vTop = 0.02 + (idx / (stations.length - 1)) * 0.46;
        return [
          { p: [-st.wBot, st.yBot, st.z], c: W, uv: [0.05, vTop] },
          { p: [-st.wBelt, st.yBelt, st.z], c: W, uv: [0.10, vTop] },
          { p: [-st.wTop, st.yTop, st.z], c: W, uv: [0.18, vTop] },
          { p: [ st.wTop, st.yTop, st.z], c: W, uv: [0.32, vTop] },
          { p: [ st.wBelt, st.yBelt, st.z], c: W, uv: [0.40, vTop] },
          { p: [ st.wBot, st.yBot, st.z], c: W, uv: [0.45, vTop] }
        ];
      });
      mb.addSmoothGrid(grid, W, paintMat, true);
      mb.addBox(0, 1.24, 1.88, 1.72, 0.08, 0.30, ar, ag, ab, 0, 0.75, 0.35);
      return mb.upload(gl);
    }

    // 1. SCULPTED UV-MAPPED LOWER BODY SHELL (Split cleanly into Left Side, Top Deck, Right Side for ZERO UV stretch!)
    const noseZ = isHatch ? -2.02 : (isCoupe ? -2.24 : -2.16);
    const tailZ = isHatch ?  1.86 : (isCoupe ?  2.14 :  2.08);
    const zSpan = tailZ - noseZ;
    const bodyStations = [
      { z: noseZ,        yBot: 0.24, yMid: 0.44, yBelt: 0.56, yCrown: 0.59, wBot: 0.66, wMid: 0.74, wBelt: 0.68, wCrown: 0.40 },
      { z: noseZ + 0.14, yBot: 0.22, yMid: 0.48, yBelt: 0.65, yCrown: 0.70, wBot: 0.84, wMid: 0.90, wBelt: 0.86, wCrown: 0.58 },
      { z: -1.62,        yBot: 0.22, yMid: 0.52, yBelt: 0.74, yCrown: 0.80, wBot: 0.92, wMid: 0.97, wBelt: 0.92, wCrown: 0.66 },
      { z: -1.25,        yBot: 0.22, yMid: 0.54, yBelt: 0.80, yCrown: 0.85, wBot: 0.95, wMid: 1.00, wBelt: 0.94, wCrown: 0.70 },
      { z: -0.78,        yBot: 0.22, yMid: 0.54, yBelt: 0.84, yCrown: 0.88, wBot: 0.93, wMid: 0.96, wBelt: 0.91, wCrown: 0.70 },
      { z: -0.10,        yBot: 0.22, yMid: 0.54, yBelt: 0.85, yCrown: 0.88, wBot: 0.92, wMid: 0.95, wBelt: 0.90, wCrown: 0.72 },
      { z:  0.68,        yBot: 0.22, yMid: 0.56, yBelt: 0.88, yCrown: 0.91, wBot: 0.94, wMid: 0.98, wBelt: 0.93, wCrown: 0.72 },
      { z:  1.26,        yBot: 0.23, yMid: 0.58, yBelt: 0.92, yCrown: 0.95, wBot: 0.95, wMid: 1.01, wBelt: 0.95, wCrown: 0.72 },
      { z:  1.66,        yBot: 0.26, yMid: 0.59, yBelt: 0.92, yCrown: 0.95, wBot: 0.92, wMid: 0.96, wBelt: 0.91, wCrown: 0.68 },
      { z: tailZ - 0.14, yBot: 0.30, yMid: 0.58, yBelt: 0.88, yCrown: 0.91, wBot: 0.85, wMid: 0.89, wBelt: 0.85, wCrown: 0.62 },
      { z: tailZ,        yBot: 0.34, yMid: 0.54, yBelt: 0.80, yCrown: 0.83, wBot: 0.68, wMid: 0.74, wBelt: 0.70, wCrown: 0.48 }
    ];

    // 1A. Left Side Panel (-X) -> Q1 (u: 0.015..0.485 front-to-back, v: 0.52..0.985 top-to-bottom)
    const leftSideGrid = bodyStations.map(st => {
      const tz = (st.z - noseZ) / zSpan;
      const u = 0.015 + tz * 0.47;
      return [
        { p: [-st.wBot,  st.yBot,  st.z], c: W, uv: [u, 0.985], m: trimMat },
        { p: [-st.wMid,  st.yMid,  st.z], c: W, uv: [u, 0.74],  m: paintMat },
        { p: [-st.wBelt, st.yBelt, st.z], c: W, uv: [u, 0.52],  m: paintMat }
      ];
    });
    mb.addSmoothGrid(leftSideGrid, W, paintMat, true);

    // 1B. Top Deck (Hood, Shoulders, Trunk) -> Q0 (u: 0.03..0.47 left-to-right, v: 0.015..0.485 front-to-back)
    const topDeckGrid = bodyStations.map((st, idx) => {
      const tz = (st.z - noseZ) / zSpan;
      const v = 0.015 + tz * 0.47;
      const isHood = idx >= 1 && idx <= 4;
      return [
        { p: [-st.wBelt,  st.yBelt,  st.z], c: W, uv: [0.03, v], m: paintMat },
        { p: [-st.wCrown, st.yCrown, st.z], c: W, uv: [0.13, v], m: paintMat },
        { p: [0, st.yCrown + (isHood ? 0.04 : 0.02), st.z], c: W, uv: [0.25, v], m: (isEvo && isHood) ? carbonMat : paintMat },
        { p: [ st.wCrown, st.yCrown, st.z], c: W, uv: [0.37, v], m: paintMat },
        { p: [ st.wBelt,  st.yBelt,  st.z], c: W, uv: [0.47, v], m: paintMat }
      ];
    });
    mb.addSmoothGrid(topDeckGrid, W, paintMat, true);

    // 1C. Right Side Panel (+X) -> Q1 with mirrored U (0.485..0.015) so numbers & text read forward on both sides!
    const rightSideGrid = bodyStations.map(st => {
      const tz = (st.z - noseZ) / zSpan;
      const u = 0.485 - tz * 0.47;
      return [
        { p: [st.wBelt, st.yBelt, st.z], c: W, uv: [u, 0.52],  m: paintMat },
        { p: [st.wMid,  st.yMid,  st.z], c: W, uv: [u, 0.74],  m: paintMat },
        { p: [st.wBot,  st.yBot,  st.z], c: W, uv: [u, 0.985], m: trimMat }
      ];
    });
    mb.addSmoothGrid(rightSideGrid, W, paintMat, true);

    // 1D. Textured Front Fascia (Q2-Top: Honeycomb Grille, Intercooler, Projector Headlights, Tow Strap, Front Plate!)
    const stF = bodyStations[0], stF1 = bodyStations[1];
    const frontGrid = [
      [
        { p: [-stF1.wBelt * 0.98, stF1.yBelt * 0.96, stF1.z - 0.01], c: W, uv: [0.985, 0.018], m: paintMat },
        { p: [-stF.wBelt,  stF.yBelt,  stF.z], c: W, uv: [0.88, 0.018], m: paintMat },
        { p: [0,           stF.yBelt + 0.02, stF.z - 0.02], c: W, uv: [0.75, 0.018], m: paintMat },
        { p: [ stF.wBelt,  stF.yBelt,  stF.z], c: W, uv: [0.62, 0.018], m: paintMat },
        { p: [ stF1.wBelt * 0.98, stF1.yBelt * 0.96, stF1.z - 0.01], c: W, uv: [0.515, 0.018], m: paintMat }
      ],
      [
        { p: [-stF1.wMid * 0.98, stF1.yMid, stF1.z - 0.01], c: W, uv: [0.985, 0.13], m: paintMat },
        { p: [-stF.wMid,  stF.yMid,  stF.z - 0.02], c: W, uv: [0.88, 0.13], m: paintMat },
        { p: [0,          stF.yMid,  stF.z - 0.03], c: W, uv: [0.75, 0.13], m: trimMat },
        { p: [ stF.wMid,  stF.yMid,  stF.z - 0.02], c: W, uv: [0.62, 0.13], m: paintMat },
        { p: [ stF1.wMid * 0.98, stF1.yMid, stF1.z - 0.01], c: W, uv: [0.515, 0.13], m: paintMat }
      ],
      [
        { p: [-stF1.wBot * 0.98, stF1.yBot, stF1.z - 0.01], c: W, uv: [0.985, 0.242], m: trimMat },
        { p: [-stF.wBot,  stF.yBot,  stF.z], c: W, uv: [0.88, 0.242], m: trimMat },
        { p: [0,          stF.yBot,  stF.z - 0.01], c: W, uv: [0.75, 0.242], m: trimMat },
        { p: [ stF.wBot,  stF.yBot,  stF.z], c: W, uv: [0.62, 0.242], m: trimMat },
        { p: [ stF1.wBot * 0.98, stF1.yBot, stF1.z - 0.01], c: W, uv: [0.515, 0.242], m: trimMat }
      ]
    ];
    mb.addSmoothGrid(frontGrid, W, paintMat, false);

    // 1E. Textured Rear Fascia (Q3-Top: Crystal Multi-Element LED Tail Lights, Rear License Plate, Emblem, Carbon Band!)
    const stR = bodyStations[bodyStations.length - 1], stR1 = bodyStations[bodyStations.length - 2];
    const rearGrid = [
      [
        { p: [-stR1.wBelt * 0.98, stR1.yBelt * 0.97, stR1.z + 0.01], c: W, uv: [0.515, 0.515], m: paintMat },
        { p: [-stR.wBelt,  stR.yBelt,  stR.z + 0.01], c: W, uv: [0.62, 0.515], m: paintMat },
        { p: [0,           stR.yBelt + 0.02, stR.z + 0.02], c: W, uv: [0.75, 0.515], m: paintMat },
        { p: [ stR.wBelt,  stR.yBelt,  stR.z + 0.01], c: W, uv: [0.88, 0.515], m: paintMat },
        { p: [ stR1.wBelt * 0.98, stR1.yBelt * 0.97, stR1.z + 0.01], c: W, uv: [0.985, 0.515], m: paintMat }
      ],
      [
        { p: [-stR1.wMid * 0.98, stR1.yMid, stR1.z + 0.01], c: W, uv: [0.515, 0.63], m: paintMat },
        { p: [-stR.wMid,  stR.yMid,  stR.z + 0.02], c: W, uv: [0.62, 0.63], m: paintMat },
        { p: [0,          stR.yMid,  stR.z + 0.025], c: W, uv: [0.75, 0.63], m: paintMat },
        { p: [ stR.wMid,  stR.yMid,  stR.z + 0.02], c: W, uv: [0.88, 0.63], m: paintMat },
        { p: [ stR1.wMid * 0.98, stR1.yMid, stR1.z + 0.01], c: W, uv: [0.985, 0.63], m: paintMat }
      ],
      [
        { p: [-stR1.wBot * 0.98, stR1.yBot, stR1.z + 0.01], c: W, uv: [0.515, 0.742], m: carbonMat },
        { p: [-stR.wBot,  stR.yBot,  stR.z + 0.01], c: W, uv: [0.62, 0.742], m: carbonMat },
        { p: [0,          stR.yBot,  stR.z + 0.01], c: W, uv: [0.75, 0.742], m: carbonMat },
        { p: [ stR.wBot,  stR.yBot,  stR.z + 0.01], c: W, uv: [0.88, 0.742], m: carbonMat },
        { p: [ stR1.wBot * 0.98, stR1.yBot, stR1.z + 0.01], c: W, uv: [0.985, 0.742], m: carbonMat }
      ]
    ];
    mb.addSmoothGrid(rearGrid, W, paintMat, true);

    // Flat dark undertray
    mb.addQuad(-0.82, 0.22, tailZ - 0.1, 0.82, 0.22, tailZ - 0.1, 0.82, 0.22, noseZ + 0.1, -0.82, 0.22, noseZ + 0.1, 0.08, 0.09, 0.11, ...WHITE_UV, 0.1, 0.0);

    // 2. RAKED GREENHOUSE / CABIN (Textured Front Windshield Sunstrip + Tinted Glass + Textured Roof!)
    const cabFrontZ = isCoupe ? -0.62 : (isHatch ? -0.82 : -0.76);
    const roofStartZ = isCoupe ? 0.02 : (isHatch ? -0.18 : -0.14);
    const roofEndZ = isHatch ? 1.38 : (isCoupe ? 0.82 : 0.94);
    const cabBackZ = isHatch ? 1.76 : (isCoupe ? 1.82 : 1.56);
    const roofH = isCoupe ? 1.28 : (isHatch ? 1.38 : 1.36);

    // Front Windshield Panel mapped to Q2-Bottom (Sunstrip banner + roll-cage silhouette + wipers!)
    const wsGrid = [
      [
        { p: [-0.76, 0.87, cabFrontZ], c: W, uv: [0.98, 0.492], m: glassMat },
        { p: [0,     0.90, cabFrontZ - 0.02], c: W, uv: [0.75, 0.492], m: glassMat },
        { p: [ 0.76, 0.87, cabFrontZ], c: W, uv: [0.52, 0.492], m: glassMat }
      ],
      [
        { p: [-0.62, roofH, roofStartZ], c: W, uv: [0.98, 0.258], m: glassMat },
        { p: [0,     roofH + 0.03, roofStartZ], c: W, uv: [0.75, 0.258], m: glassMat },
        { p: [ 0.62, roofH, roofStartZ], c: W, uv: [0.52, 0.258], m: glassMat }
      ]
    ];
    mb.addSmoothGrid(wsGrid, W, glassMat, true);

    // Side & Rear Tinted Greenhouse Glass (deep reflective tint)
    const glassCol = [0.09, 0.14, 0.21];
    const cabinStations = [
      { z: cabFrontZ,  y0: 0.84, y1: 0.87, w0: 0.82, w1: 0.76 },
      { z: roofStartZ, y0: 0.86, y1: roofH, w0: 0.82, w1: 0.62 },
      { z: (roofStartZ + roofEndZ) * 0.5, y0: 0.87, y1: roofH + 0.04, w0: 0.83, w1: 0.63 },
      { z: roofEndZ,   y0: 0.90, y1: roofH, w0: 0.83, w1: 0.61 },
      { z: cabBackZ,   y0: 0.91, y1: isHatch ? 0.96 : 0.93, w0: 0.81, w1: 0.72 }
    ];
    const glassGrid = cabinStations.map(st => [
      { p: [-st.w0, st.y0, st.z], c: glassCol, uv: [0.492, 0.492], m: glassMat },
      { p: [-st.w1, st.y1, st.z], c: glassCol, uv: [0.492, 0.492], m: glassMat },
      { p: [0,      st.y1 + 0.025, st.z], c: glassCol, uv: [0.492, 0.492], m: glassMat },
      { p: [ st.w1, st.y1, st.z], c: glassCol, uv: [0.492, 0.492], m: glassMat },
      { p: [ st.w0, st.y0, st.z], c: glassCol, uv: [0.492, 0.492], m: glassMat }
    ]);
    mb.addSmoothGrid(glassGrid, glassCol, glassMat, true);

    // Painted Crowned Roof Panel mapped to Q0 Roof Number Box (u: 0.10..0.40, v: 0.21..0.36)!
    const roofStations = [
      { z: roofStartZ - 0.02, y: roofH + 0.008, w: 0.61, v: 0.21 },
      { z: (roofStartZ + roofEndZ) * 0.5, y: roofH + 0.052, w: 0.62, v: 0.285 },
      { z: roofEndZ + 0.02, y: roofH + 0.008, w: 0.60, v: 0.36 }
    ];
    const roofGrid = roofStations.map(st => [
      { p: [-st.w, st.y - 0.015, st.z], c: W, uv: [0.10, st.v] },
      { p: [-st.w * 0.45, st.y + 0.012, st.z], c: W, uv: [0.18, st.v] },
      { p: [0, st.y + 0.022, st.z], c: W, uv: [0.25, st.v] },
      { p: [ st.w * 0.45, st.y + 0.012, st.z], c: W, uv: [0.32, st.v] },
      { p: [ st.w, st.y - 0.015, st.z], c: W, uv: [0.40, st.v] }
    ]);
    mb.addSmoothGrid(roofGrid, W, paintMat, true);

    // Painted A-Pillars, B-Pillars & C-Pillars framing the glass
    for (const side of [-1, 1]) {
      const ax0 = side * 0.80, ay0 = 0.85, az0 = cabFrontZ + 0.02;
      const ax1 = side * 0.61, ay1 = roofH, az1 = roofStartZ;
      mb.addQuad(
        ax0 - side * 0.04, ay0, az0, ax0 + side * 0.02, ay0, az0,
        ax1 + side * 0.02, ay1, az1, ax1 - side * 0.04, ay1, az1,
        br, bg, bb, ...WHITE_UV, 0.90, 0.55
      );
      const cx0 = side * 0.81, cy0 = 0.90, cz0 = cabBackZ - 0.06;
      const cx1 = side * 0.60, cy1 = roofH, cz1 = roofEndZ;
      mb.addQuad(
        cx0 - side * 0.04, cy0, cz0, cx0 + side * 0.03, cy0, cz0,
        cx1 + side * 0.03, cy1, cz1, cx1 - side * 0.04, cy1, cz1,
        br, bg, bb, ...WHITE_UV, 0.90, 0.55
      );
      const bz = (roofStartZ + roofEndZ) * 0.48;
      mb.addBox(side * 0.73, (0.87 + roofH) * 0.5, bz, 0.04, roofH - 0.85, 0.11, 0.09, 0.10, 0.12, 0, 0.35, 0.1);
    }

    // 3. SCULPTED ROUNDED WIDEBODY WHEEL ARCHES & DARK WHEEL WELLS (4 corners)
    const archCoords = [[-0.95, -1.30], [0.95, -1.30], [-0.96, 1.26], [0.96, 1.26]];
    for (const [ax, az] of archCoords) {
      const side = Math.sign(ax);
      const archSegs = 8;
      const rIn = 0.42, rOut = 0.51;
      const innerX = side * 0.84, outerX = side * 1.03;
      const archGrid = [];
      for (let i = 0; i <= archSegs; i++) {
        const ang = (i / archSegs) * Math.PI;
        const cz = az - Math.cos(ang) * rOut;
        const cy = 0.34 + Math.sin(ang) * rOut;
        const iz = az - Math.cos(ang) * rIn;
        const iy = 0.34 + Math.sin(ang) * rIn;
        archGrid.push([
          { p: [innerX, cy + 0.03, cz], c: [br, bg, bb], uv: [0.492, 0.492], m: paintMat },
          { p: [outerX, cy, cz], c: [br * 0.98, bg * 0.98, bb * 0.98], uv: [0.492, 0.492], m: paintMat },
          { p: [outerX - side * 0.03, iy, iz], c: [0.10, 0.11, 0.13], uv: [0.492, 0.492], m: trimMat }
        ]);
      }
      mb.addSmoothGrid(archGrid, [br, bg, bb], paintMat, side > 0);
      mb.addBox(side * 0.78, 0.44, az, 0.34, 0.48, 0.78, 0.06, 0.07, 0.08, 0, 0.08, 0.0);
    }

    // 4. CARBON FRONT SPLITTER, RALLY LAMP POD & HOOD SCOOP
    // Woven Carbon-Fiber Front Splitter
    mb.addBox(0, 0.21, noseZ + 0.08, 1.76, 0.06, 0.34, 1, 1, 1, 0, 0.42, 0.25, CARBON_UV);

    // Emissive Headlight Accent Lenses (subtle depth pop over textured projector lamps)
    for (const side of [-1, 1]) {
      mb.addCylZ(side * 0.68, 0.35, noseZ - 0.01, noseZ + 0.07, 0.068, 0.068, 10, 1.0, 0.95, 0.72, glowMat[0], 0.0);
    }

    // Rally 4-Lamp Carbon Hood Pod (classic WRC silhouette on Comet R4, Falke 16 & Lynx Evo!)
    if (!isCoupe) {
      mb.addBox(0, 0.74, noseZ + 0.26, 0.86, 0.15, 0.22, 1, 1, 1, 0, 0.45, 0.25, CARBON_UV);
      for (const lx of [-0.30, -0.10, 0.10, 0.30]) {
        mb.addCylZ(lx, 0.74, noseZ + 0.13, noseZ + 0.24, 0.076, 0.080, 10, 1.0, 0.97, 0.84, glowMat[0], 0.0);
      }
    }

    // 5. HOOD SCOOP / CARBON CANARDS, SIDE MIRRORS, CARBON SKIRTS & ROOF SCOOP
    if (isEvo) {
      for (const side of [-1, 1]) {
        mb.addBox(side * 0.92, 0.34, noseZ + 0.20, 0.16, 0.03, 0.22, 1, 1, 1, side * -0.25, 0.4, 0.2, CARBON_UV);
      }
    } else if (!isHatch) {
      // Sculpted WRC Turbo Intercooler Hood Scoop
      mb.addBox(0, 0.89, -1.22, 0.56, 0.09, 0.46, br, bg, bb, 0, 0.92, 0.58);
      mb.addBox(0, 0.88, -1.45, 0.46, 0.06, 0.04, 0.08, 0.09, 0.10, 0, 0.1, 0.0);
    }

    for (const side of [-1, 1]) {
      // Woven Carbon Side Skirts
      mb.addBox(side * 0.95, 0.21, 0.0, 0.10, 0.06, 1.72, 1, 1, 1, 0, 0.4, 0.2, CARBON_UV);
      // Aerodynamic Side Mirrors on Stalks
      mb.addBox(side * 0.92, 0.92, cabFrontZ + 0.22, 0.16, 0.04, 0.06, 1, 1, 1, 0, 0.4, 0.2, CARBON_UV);
      mb.addBox(side * 1.02, 0.95, cabFrontZ + 0.24, 0.18, 0.11, 0.12, br, bg, bb, side * -0.15, 0.92, 0.58);
      // Rally Mudflaps
      mb.addBox(side * 0.84, 0.22, 1.72, 0.32, 0.24, 0.035, ar, ag, ab, 0, 0.35, 0.05);
    }

    // Roof Rally Air Scoop & Whip Antenna
    mb.addBox(0, roofH + 0.07, roofStartZ + 0.18, 0.30, 0.08, 0.28, ar, ag, ab, 0, 0.9, 0.5);
    mb.addBox(0, roofH + 0.18, roofEndZ - 0.12, 0.02, 0.28, 0.02, 0.16, 0.17, 0.19, 0, 0.4, 0.3);

    // 6. SCULPTED REAR WING, CARBON DIFFUSER & TWIN CHROME EXHAUST
    const wingZ = isHatch ? 1.56 : tailZ - 0.16;
    const wingY = isHatch ? roofH + 0.06 : 1.24;
    const wingSpan = isHatch ? 1.48 : 1.76;
    for (const side of [-1, 1]) {
      mb.addBox(side * (wingSpan * 0.38), (0.92 + wingY) * 0.5, wingZ, 0.05, wingY - 0.88, 0.28, 1, 1, 1, 0, 0.45, 0.25, CARBON_UV);
      mb.addBox(side * (wingSpan * 0.5), wingY, wingZ + 0.02, 0.04, 0.24, 0.38, br, bg, bb, 0, 0.92, 0.58);
    }
    if (isEvo) {
      mb.addBox(0, wingY + 0.03, wingZ, wingSpan, 0.055, 0.32, 1, 1, 1, 0, 0.55, 0.35, CARBON_UV);
    } else {
      mb.addBox(0, wingY + 0.03, wingZ, wingSpan, 0.055, 0.32, ar, ag, ab, 0, 0.92, 0.55);
    }
    if (!isHatch) {
      mb.addBox(0, wingY - 0.11, wingZ + 0.02, wingSpan * 0.74, 0.035, 0.22, br, bg, bb, 0, 0.9, 0.55);
    }

    // Woven Carbon Rear Aerodynamic Diffuser with 4 Fins + Twin Chrome Exhaust Tips!
    mb.addBox(0, 0.27, tailZ - 0.07, 1.44, 0.15, 0.22, 1, 1, 1, 0, 0.42, 0.25, CARBON_UV);
    for (const fx of [-0.42, -0.14, 0.14, 0.42]) {
      mb.addBox(fx, 0.26, tailZ - 0.02, 0.03, 0.14, 0.20, 1, 1, 1, 0, 0.42, 0.25, CARBON_UV);
    }
    mb.addCylZ( 0.54, 0.26, tailZ - 0.12, tailZ + 0.07, 0.062, 0.066, 12, 0.85, 0.88, 0.92, chromeMat[0], chromeMat[1]);
    mb.addCylZ(-0.54, 0.26, tailZ - 0.12, tailZ + 0.07, 0.062, 0.066, 12, 0.85, 0.88, 0.92, chromeMat[0], chromeMat[1]);

    return mb.upload(gl);
  }

  // Build Realistic UV-Textured 3D Rally Wheel (herringbone rally tread texture + 6-spoke alloy rim + brake rotor & red caliper!)
  function buildWheelMesh(gl, rimRGB = [0.92, 0.80, 0.30]) {
    const mb = new MeshBuilder(true, true);
    const segs = 18;
    const rad = 0.36;
    const rimR = 0.24;
    const hw = 0.145;
    const shW = 0.125;
    const [rr, rg, rb] = rimRGB;
    const WHITE_UV = [0.490, 0.490, 0.496, 0.496];

    // 1. Rounded Rubber Tire Profile mapped to Q3-BR Herringbone Rally Tread Texture!
    const profile = [
      [-hw * 0.92, rimR,        0.76],
      [-hw,        rimR + 0.06, 0.78],
      [-shW,       rad - 0.012, 0.81],
      [0,          rad,         0.875],
      [ shW,       rad - 0.012, 0.94],
      [ hw,        rimR + 0.06, 0.97],
      [ hw * 0.92, rimR,        0.99]
    ];
    const tireGrid = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      // Tile tread smoothly around circumference within Q3-BR (v: 0.76..0.99)
      const vCycle = 0.76 + ((i % 3) / 3) * 0.22;
      tireGrid.push(profile.map(([px, pr, pu], pi) => {
        const isTread = pi >= 2 && pi <= 4;
        return {
          p: [px, ca * pr, sa * pr],
          c: isTread ? [1, 1, 1] : [0.78, 0.80, 0.84],
          uv: [pu, vCycle],
          m: [0.18, 0.05]
        };
      }));
    }
    mb.addSmoothGrid(tireGrid, [1, 1, 1], [0.18, 0.05], true);

    // 2. Recessed Alloy Barrel, Outer Lip, Hub & 6 Sculpted Rally Spokes + Steel Brake Rotor & Red Caliper
    for (const side of [-1, 1]) {
      const faceX = side * (hw * 0.88);
      const innerX = side * (hw * 0.42);
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const y0 = Math.cos(a0), z0 = Math.sin(a0);
        const y1 = Math.cos(a1), z1 = Math.sin(a1);
        const p0 = [faceX, y0 * rimR, z0 * rimR];
        const p1 = [faceX, y1 * rimR, z1 * rimR];
        const p2 = [innerX, y1 * (rimR - 0.03), z1 * (rimR - 0.03)];
        const p3 = [innerX, y0 * (rimR - 0.03), z0 * (rimR - 0.03)];
        if (side > 0) mb.addQuad(...p0, ...p1, ...p2, ...p3, rr, rg, rb, ...WHITE_UV, 0.94, 0.88);
        else mb.addQuad(...p1, ...p0, ...p3, ...p2, rr, rg, rb, ...WHITE_UV, 0.94, 0.88);

        const rotR = rimR * 0.78;
        const bCol = (i >= 2 && i <= 5) ? [0.88, 0.14, 0.12] : [0.58, 0.61, 0.66];
        if (side > 0) mb.addTri(innerX * 0.7, 0, 0, innerX * 0.7, y0 * rotR, z0 * rotR, innerX * 0.7, y1 * rotR, z1 * rotR, ...bCol, 0.492, 0.492, 0.492, 0.492, 0.492, 0.492, 0.82, 0.85);
        else mb.addTri(innerX * 0.7, 0, 0, innerX * 0.7, y1 * rotR, z1 * rotR, innerX * 0.7, y0 * rotR, z0 * rotR, ...bCol, 0.492, 0.492, 0.492, 0.492, 0.492, 0.492, 0.82, 0.85);
      }

      for (let sp = 0; sp < 6; sp++) {
        const ang = (sp / 6) * Math.PI * 2;
        const c = Math.cos(ang), s = Math.sin(ang);
        const ny = -s * 0.026, nz = c * 0.026;
        const q0 = [faceX * 0.94, c * 0.05 - ny, s * 0.05 - nz];
        const q1 = [faceX * 0.94, c * 0.05 + ny, s * 0.05 + nz];
        const q2 = [faceX * 0.98, c * (rimR - 0.01) + ny * 0.75, s * (rimR - 0.01) + nz * 0.75];
        const q3 = [faceX * 0.98, c * (rimR - 0.01) - ny * 0.75, s * (rimR - 0.01) - nz * 0.75];
        if (side > 0) mb.addQuad(...q0, ...q1, ...q2, ...q3, rr, rg, rb, ...WHITE_UV, 0.95, 0.90);
        else mb.addQuad(...q1, ...q0, ...q3, ...q2, rr, rg, rb, ...WHITE_UV, 0.95, 0.90);
      }
      mb.addBox(faceX * 0.96, 0, 0, 0.025, 0.09, 0.09, 0.16, 0.18, 0.22, 0, 0.85, 0.75);
    }

    return mb.upload(gl);
  }

  // Build brake glow bar & ground shadow quad
  function buildUnitQuad(gl, r, g, b) {
    const mb = new MeshBuilder(false);
    mb.addQuad(-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5, r, g, b);
    return mb.upload(gl);
  }

  // Build entire Stage Static Geometry (Road + Terrain + Props + Landmarks + Checkpoints + Barriers)
  function buildStageMeshes(gl, track) {
    const { samples, stageMeta, checkpoints, landmarks } = track;
    const N = samples.length;
    const roadMB = new MeshBuilder(true);
    const worldMB = new MeshBuilder(false);

    // Deterministic seeded PRNG per stage
    let seed = (stageMeta.index + 1) * 9187;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

    const [tAr, tAg, tAb] = stageMeta.terrainColorA;
    const [tBr, tBg, tBb] = stageMeta.terrainColorB;

    // 1. Road Ribbon (Textured) + Shoulders + Terrain Skirts
    for (let i = 0; i < N - 1; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const sIdx = SURFACE_INDEX[a.surface] ?? 2;
      const u0 = (sIdx + 0.03) / 8.0;
      const u1 = (sIdx + 0.97) / 8.0;
      const v0 = a.s * 0.085;
      const v1 = b.s * 0.085;

      const bA = Math.sin(a.bank), bB = Math.sin(b.bank);
      const aL = [a.x - a.rx * a.halfWidth, a.y - a.halfWidth * bA, a.z - a.rz * a.halfWidth];
      const aR = [a.x + a.rx * a.halfWidth, a.y + a.halfWidth * bA, a.z + a.rz * a.halfWidth];
      const bL = [b.x - b.rx * b.halfWidth, b.y - b.halfWidth * bB, b.z - b.rz * b.halfWidth];
      const bR = [b.x + b.rx * b.halfWidth, b.y + b.halfWidth * bB, b.z + b.rz * b.halfWidth];

      // Slight highlight tint if 50m ahead of surface transition (subtle cue)
      let tintR = 1, tintG = 1, tintB = 1;
      if (a.transitionAhead && (i % 4 < 2)) {
        // Subtle painted caution band on road edges
        tintR = 1.06; tintG = 1.04; tintB = 0.96;
      }
      roadMB.addQuad(
        aL[0], aL[1], aL[2],
        aR[0], aR[1], aR[2],
        bR[0], bR[1], bR[2],
        bL[0], bL[1], bL[2],
        tintR, tintG, tintB, u0, v0, u1, v1
      );

      // Shoulders (2.8m wide on each side)
      const shW = 2.8;
      const aSL = [a.x - a.rx * (a.halfWidth + shW), a.y - (a.halfWidth + shW) * bA - 0.15, a.z - a.rz * (a.halfWidth + shW)];
      const aSR = [a.x + a.rx * (a.halfWidth + shW), a.y + (a.halfWidth + shW) * bA - 0.15, a.z + a.rz * (a.halfWidth + shW)];
      const bSL = [b.x - b.rx * (b.halfWidth + shW), b.y - (b.halfWidth + shW) * bB - 0.15, b.z - b.rz * (b.halfWidth + shW)];
      const bSR = [b.x + b.rx * (b.halfWidth + shW), b.y + (b.halfWidth + shW) * bB - 0.15, b.z + b.rz * (b.halfWidth + shW)];

      // Red/white curb stripes on corners (grade 1-4)
      const isCorner = Math.abs(a.k) > 0.009;
      let srL = tAr * 0.9, sgL = tAg * 0.9, sbL = tAb * 0.9;
      let srR = srL, sgR = sgL, sbR = sbL;
      if (isCorner) {
        const stripe = (Math.floor(i / 2) % 2 === 0);
        if (a.k > 0) {
          // Turning right -> left is outer curb
          if (stripe) { srL = 0.92; sgL = 0.18; sbL = 0.16; } else { srL = 0.96; sgL = 0.96; sbL = 0.96; }
        } else {
          if (stripe) { srR = 0.92; sgR = 0.18; sbR = 0.16; } else { srR = 0.96; sgR = 0.96; sbR = 0.96; }
        }
      }
      worldMB.addQuad(...aSL, ...aL, ...bL, ...bSL, srL, sgL, sbL);
      worldMB.addQuad(...aR, ...aSR, ...bSR, ...bR, srR, sgR, sbR);

      // Wide Terrain Skirts (sampled every 3rd segment to keep vertex budget ultra-fast)
      if (i % 3 === 0 && i + 3 < N) {
        const c = samples[i + 3];
        const bC = Math.sin(c.bank);
        const cSL = [c.x - c.rx * (c.halfWidth + shW), c.y - (c.halfWidth + shW) * bC - 0.15, c.z - c.rz * (c.halfWidth + shW)];
        const cSR = [c.x + c.rx * (c.halfWidth + shW), c.y + (c.halfWidth + shW) * bC - 0.15, c.z + c.rz * (c.halfWidth + shW)];

        const hillA = Math.sin(a.s * 0.014) * 14 + Math.cos(a.s * 0.031) * 6;
        const hillC = Math.sin(c.s * 0.014) * 14 + Math.cos(c.s * 0.031) * 6;

        let midOffL = 16, farOffL = 34;
        let midYL_A = a.y + 4 + hillA * 0.4, midYL_C = c.y + 4 + hillC * 0.4;
        let midYR_A = a.y - 3 - hillA * 0.3, midYR_C = c.y - 3 - hillC * 0.3;
        let farYL_A = a.y + 24 + hillA, farYL_C = c.y + 24 + hillC;
        let farYR_A = a.y + 12 - hillA * 0.5, farYR_C = c.y + 12 - hillC * 0.5;

        if (stageMeta.propStyle === 'harbor') {
          // Flat harbor quay on left, ocean water on right!
          midYL_A = a.y - 0.2; midYL_C = c.y - 0.2;
          farYL_A = a.y - 0.2; farYL_C = c.y - 0.2;
          midYR_A = a.y - 3.2; midYR_C = c.y - 3.2;
          farYR_A = a.y - 3.5; farYR_C = c.y - 3.5;
        } else if (stageMeta.propStyle === 'canyon') {
          // Stepped red rock canyon walls on both sides
          midYL_A = a.y + 12 + Math.abs(hillA) * 0.6;
          midYL_C = c.y + 12 + Math.abs(hillC) * 0.6;
          midYR_A = a.y + 8 + Math.abs(hillA) * 0.5;
          midYR_C = c.y + 8 + Math.abs(hillC) * 0.5;
        } else if (stageMeta.propStyle === 'volcano') {
          // Dramatic caldera cliff on left, glowing lava valley on right
          midYL_A = a.y + 16 + Math.abs(hillA) * 0.7;
          midYL_C = c.y + 16 + Math.abs(hillC) * 0.7;
          midYR_A = a.y - 9;
          midYR_C = c.y - 9;
          farYR_A = a.y - 11;
          farYR_C = c.y - 11;
        }

        const aML = [a.x - a.rx * (a.halfWidth + midOffL), midYL_A, a.z - a.rz * (a.halfWidth + midOffL)];
        const cML = [c.x - c.rx * (c.halfWidth + midOffL), midYL_C, c.z - c.rz * (c.halfWidth + midOffL)];
        const aFL = [a.x - a.rx * (a.halfWidth + farOffL), farYL_A, a.z - a.rz * (a.halfWidth + farOffL)];
        const cFL = [c.x - c.rx * (c.halfWidth + farOffL), farYL_C, c.z - c.rz * (c.halfWidth + farOffL)];

        const aMR = [a.x + a.rx * (a.halfWidth + midOffL), midYR_A, a.z + a.rz * (a.halfWidth + midOffL)];
        const cMR = [c.x + c.rx * (c.halfWidth + midOffL), midYR_C, c.z + c.rz * (c.halfWidth + midOffL)];
        const aFR = [a.x + a.rx * (a.halfWidth + farOffL), farYR_A, a.z + a.rz * (a.halfWidth + farOffL)];
        const cFR = [c.x + c.rx * (c.halfWidth + farOffL), farYR_C, c.z + c.rz * (c.halfWidth + farOffL)];

        const alt = ((i / 3) % 2 === 0) ? 1.0 : 0.94;
        worldMB.addQuad(...aML, ...aSL, ...cSL, ...cML, tAr * alt, tAg * alt, tAb * alt);
        worldMB.addQuad(...aFL, ...aML, ...cML, ...cFL, tBr * alt, tBg * alt, tBb * alt);

        if (stageMeta.propStyle === 'harbor') {
          // Ocean water shimmering teal on the right side
          worldMB.addQuad(...aSR, ...aMR, ...cMR, ...cSR, 0.10, 0.34, 0.48);
          worldMB.addQuad(...aMR, ...aFR, ...cFR, ...cMR, 0.08, 0.28, 0.44);
        } else if (stageMeta.propStyle === 'volcano') {
          // Dark basalt cliff & bright lava glow channel in valley
          worldMB.addQuad(...aSR, ...aMR, ...cMR, ...cSR, tBr * alt, tBg * alt, tBb * alt);
          const lavaGlow = (i % 9 === 0);
          worldMB.addQuad(...aMR, ...aFR, ...cFR, ...cMR, lavaGlow ? 0.96 : 0.26, lavaGlow ? 0.34 : 0.16, lavaGlow ? 0.06 : 0.14);
        } else {
          worldMB.addQuad(...aSR, ...aMR, ...cMR, ...cSR, tAr * alt, tAg * alt, tAb * alt);
          worldMB.addQuad(...aMR, ...aFR, ...cFR, ...cMR, tBr * alt, tBg * alt, tBb * alt);
        }
      }

      // Guardrails / Corner Chevrons (high visibility for 90s arcade readability!)
      if (i % 4 === 0 && i + 4 < N) {
        const d = samples[i + 4];
        const railH = 0.85;
        const railDist = a.halfWidth + 2.3;
        const railDistD = d.halfWidth + 2.3;
        if (Math.abs(a.k) > 0.008 || stageMeta.propStyle === 'harbor') {
          // Outer guardrail
          const side = a.k >= 0 ? -1 : 1; // outer edge of turn
          const pA0 = [a.x + side * a.rx * railDist, a.y + 0.1, a.z + side * a.rz * railDist];
          const pA1 = [a.x + side * a.rx * railDist, a.y + railH, a.z + side * a.rz * railDist];
          const pD0 = [d.x + side * d.rx * railDistD, d.y + 0.1, d.z + side * d.rz * railDistD];
          const pD1 = [d.x + side * d.rx * railDistD, d.y + railH, d.z + side * d.rz * railDistD];
          const isRed = (i % 8 === 0);
          const cr = isRed ? 0.95 : 0.96, cg = isRed ? 0.20 : 0.95, cb = isRed ? 0.14 : 0.92;
          if (side < 0) {
            worldMB.addQuad(...pA0, ...pD0, ...pD1, ...pA1, cr, cg, cb);
          } else {
            worldMB.addQuad(...pD0, ...pA0, ...pA1, ...pD1, cr, cg, cb);
          }
          // Tall Yellow/Black Chevron Signboard on tight turns (Grade 1-3)
          if (Math.abs(a.k) > 0.0135 && i % 8 === 0) {
            const sx = a.x + side * a.rx * (railDist + 0.8);
            const sz = a.z + side * a.rz * (railDist + 0.8);
            worldMB.addBox(sx, a.y + 0.9, sz, 0.2, 1.8, 0.2, 0.3, 0.3, 0.35, -a.heading);
            worldMB.addBox(sx, a.y + 2.1, sz, 1.6, 1.1, 0.18, 0.98, 0.82, 0.08, -a.heading);
            worldMB.addBox(sx, a.y + 2.1, sz, 0.9, 0.5, 0.22, 0.12, 0.12, 0.14, -a.heading);
          }
        }
      }
    }

    // 2. Start Gantry, Checkpoints, and Finish Gantry
    const addGantry = (sample, topColor, pillarColor) => {
      const span = sample.width + 4.4;
      const h = 6.2;
      const lx = sample.x - sample.rx * (span * 0.5);
      const lz = sample.z - sample.rz * (span * 0.5);
      const rx = sample.x + sample.rx * (span * 0.5);
      const rz = sample.z + sample.rz * (span * 0.5);
      worldMB.addBox(lx, sample.y + h * 0.5, lz, 0.75, h, 0.75, ...pillarColor, -sample.heading);
      worldMB.addBox(rx, sample.y + h * 0.5, rz, 0.75, h, 0.75, ...pillarColor, -sample.heading);
      worldMB.addBox(sample.x, sample.y + h - 0.55, sample.z, span + 1.0, 1.35, 1.1, ...topColor, -sample.heading);
      // White accent banner trim
      worldMB.addBox(sample.x, sample.y + h - 0.55, sample.z, span * 0.68, 0.55, 1.22, 0.98, 0.98, 0.98, -sample.heading);
    };
    addGantry(track.sampleAt(16), [0.95, 0.22, 0.14], [0.95, 0.95, 0.96]); // START
    for (const cp of checkpoints) {
      const sp = track.sampleAt(cp.s);
      if (cp.isFinish) {
        addGantry(sp, [0.10, 0.12, 0.15], [0.98, 0.80, 0.10]); // FINISH
      } else {
        addGantry(sp, [0.98, 0.72, 0.08], [0.16, 0.52, 0.90]); // CHECKPOINT
      }
    }

    // 3. Stage Landmarks (Rock Arch, Bascule Drawbridge, Jump Ramps)
    for (const lm of landmarks) {
      const sp = track.sampleAt(lm.sMid);
      if (lm.type === 'rock_arch') {
        const span = sp.width + 7.5;
        const archCol = stageMeta.propStyle === 'volcano' ? [0.24, 0.22, 0.24] : [0.76, 0.34, 0.18];
        const lx = sp.x - sp.rx * (span * 0.5);
        const lz = sp.z - sp.rz * (span * 0.5);
        const rx = sp.x + sp.rx * (span * 0.5);
        const rz = sp.z + sp.rz * (span * 0.5);
        worldMB.addBox(lx, sp.y + 6.5, lz, 4.8, 15.0, 8.5, ...archCol, -sp.heading);
        worldMB.addBox(rx, sp.y + 6.5, rz, 4.8, 15.0, 8.5, ...archCol, -sp.heading);
        worldMB.addBox(sp.x, sp.y + 12.2, sp.z, span + 6.0, 4.4, 9.2, archCol[0] * 1.1, archCol[1] * 1.1, archCol[2] * 1.1, -sp.heading);
      } else if (lm.type === 'drawbridge') {
        // Steel bascule bridge towers + trusses!
        const span = sp.width + 3.2;
        const lx = sp.x - sp.rx * (span * 0.5);
        const lz = sp.z - sp.rz * (span * 0.5);
        const rx = sp.x + sp.rx * (span * 0.5);
        const rz = sp.z + sp.rz * (span * 0.5);
        const steel = [0.20, 0.42, 0.64];
        worldMB.addBox(lx, sp.y + 7.0, lz, 1.4, 15.0, 2.2, ...steel, -sp.heading);
        worldMB.addBox(rx, sp.y + 7.0, rz, 1.4, 15.0, 2.2, ...steel, -sp.heading);
        worldMB.addBox(sp.x, sp.y + 13.5, sp.z, span + 2.0, 1.8, 2.2, 0.92, 0.62, 0.12, -sp.heading);
        // Side bridge railing trusses
        const spStart = track.sampleAt(lm.sStart + 20);
        const spEnd = track.sampleAt(lm.sEnd - 20);
        for (const p of [spStart, sp, spEnd]) {
          worldMB.addBox(p.x - p.rx * (span * 0.48), p.y + 1.4, p.z - p.rz * (span * 0.48), 0.5, 2.6, 16.0, ...steel, -p.heading);
          worldMB.addBox(p.x + p.rx * (span * 0.48), p.y + 1.4, p.z + p.rz * (span * 0.48), 0.5, 2.6, 16.0, ...steel, -p.heading);
        }
      } else if (lm.type === 'big_jump' || lm.type === 'jump') {
        const spRamp = track.sampleAt(lm.sStart + (lm.sEnd - lm.sStart) * 0.42);
        const span = spRamp.width + 3.2;
        // Bright yellow jump flag poles on both sides of crest
        for (const side of [-1, 1]) {
          const px = spRamp.x + side * spRamp.rx * (span * 0.5);
          const pz = spRamp.z + side * spRamp.rz * (span * 0.5);
          worldMB.addBox(px, spRamp.y + 2.5, pz, 0.3, 5.0, 0.3, 0.98, 0.82, 0.08, -spRamp.heading);
          worldMB.addBox(px, spRamp.y + 4.4, pz, 1.8, 1.1, 0.15, 0.96, 0.26, 0.10, -spRamp.heading);
        }
      }
    }

    // 4. Surface Transition Warning Signboards 50m Ahead (Spec Section 7)
    for (const sc of track.surfaceChanges) {
      const warnS = Math.max(20, sc.s - 50);
      const sp = track.sampleAt(warnS);
      const nextSurf = window.GRAVEL_DATA.SURFACES[sc.to];
      const badgeRGB = hexToRgb(nextSurf.badgeColor);
      for (const side of [-1, 1]) {
        const px = sp.x + side * sp.rx * (sp.halfWidth + 3.0);
        const pz = sp.z + side * sp.rz * (sp.halfWidth + 3.0);
        worldMB.addBox(px, sp.y + 1.4, pz, 0.22, 2.8, 0.22, 0.85, 0.85, 0.88, -sp.heading);
        worldMB.addBox(px, sp.y + 2.7, pz, 1.7, 1.1, 0.20, badgeRGB[0], badgeRGB[1], badgeRGB[2], -sp.heading);
      }
    }

    // 5. Thematic Roadside Props (Trees, Mesas, Harbor Cranes, Containers, Basalt Spires)
    for (let i = 10; i < N - 12; i += 7) {
      const sp = samples[i];
      for (const side of [-1, 1]) {
        if (rand() > 0.62) continue;
        const dist = sp.halfWidth + 5.5 + rand() * 18.0;
        const px = sp.x + side * sp.rx * dist;
        const pz = sp.z + side * sp.rz * dist;
        const py = sp.y + (stageMeta.propStyle === 'harbor' ? 0 : (rand() - 0.3) * 3.0);

        if (stageMeta.propStyle === 'canyon') {
          if (rand() < 0.45) {
            // Red mesa rock pillar
            const w = 3.5 + rand() * 5.0;
            const h = 5.0 + rand() * 14.0;
            worldMB.addBox(px, py + h * 0.45, pz, w, h, w * 0.9, 0.74 + rand() * 0.1, 0.33 + rand() * 0.08, 0.18, rand() * 3);
          } else {
            // Desert shrub / cactus
            worldMB.addBox(px, py + 1.4, pz, 0.7, 2.8, 0.7, 0.24, 0.56, 0.26);
            worldMB.addBox(px + 0.6, py + 1.8, pz, 0.8, 0.45, 0.45, 0.22, 0.52, 0.24);
          }
        } else if (stageMeta.propStyle === 'harbor') {
          if (side < 0) {
            // Harbor containers & cranes on land side (left)
            if (rand() < 0.22) {
              // Tall orange/blue gantry crane!
              worldMB.addBox(px, py + 11, pz, 1.6, 22, 1.6, 0.92, 0.36, 0.12, -sp.heading);
              worldMB.addBox(px + sp.rx * 6, py + 19, pz + sp.rz * 6, 18, 1.6, 1.8, 0.94, 0.42, 0.14, -sp.heading);
            } else {
              // Colorful shipping containers
              const cols = [[0.84, 0.22, 0.20], [0.16, 0.46, 0.78], [0.92, 0.68, 0.14], [0.18, 0.62, 0.42]];
              const c = cols[Math.floor(rand() * cols.length)];
              worldMB.addBox(px, py + 1.6, pz, 3.2, 3.2, 7.2, ...c, -sp.heading);
              if (rand() < 0.45) {
                const c2 = cols[Math.floor(rand() * cols.length)];
                worldMB.addBox(px, py + 4.8, pz, 3.2, 3.2, 7.2, ...c2, -sp.heading);
              }
            }
          } else {
            // Harbor dock bollards / streetlamps on ocean edge
            const lx = sp.x + sp.rx * (sp.halfWidth + 3.2);
            const lz = sp.z + sp.rz * (sp.halfWidth + 3.2);
            worldMB.addBox(lx, sp.y + 3.5, lz, 0.26, 7.0, 0.26, 0.35, 0.40, 0.46);
            worldMB.addBox(lx - sp.rx * 0.9, sp.y + 6.9, lz - sp.rz * 0.9, 1.8, 0.32, 0.45, 1.0, 0.90, 0.56, -sp.heading);
          }
        } else if (stageMeta.propStyle === 'birch') {
          // Iconic white-bark birch trees with snow-dusted pine/birch foliage!
          const h = 6.5 + rand() * 5.5;
          worldMB.addBox(px, py + h * 0.4, pz, 0.55, h * 0.8, 0.55, 0.93, 0.94, 0.96);
          worldMB.addBox(px, py + h * 0.25, pz, 0.60, 0.35, 0.60, 0.18, 0.20, 0.22); // black bark band
          worldMB.addPyramid(px, py + h * 0.5, pz, 2.2 + rand() * 0.8, 4.5, 0.16, 0.46, 0.34);
          worldMB.addPyramid(px, py + h * 0.72, pz, 1.7 + rand() * 0.6, 3.4, 0.92, 0.96, 1.0); // snow cap!
        } else {
          // Volcano: dark jagged basalt spires & glowing magma vents
          const h = 6.0 + rand() * 14.0;
          worldMB.addPyramid(px, py - 1, pz, 2.6 + rand() * 2.5, h, 0.22, 0.20, 0.22);
          if (rand() < 0.25) {
            worldMB.addBox(px, py + 0.6, pz, 3.2, 0.8, 3.2, 0.98, 0.38, 0.08);
          }
        }
      }
    }

    return {
      road: roadMB.upload(gl),
      world: worldMB.upload(gl)
    };
  }

  function hexToRgb(hex) {
    const v = parseInt(hex.replace('#', ''), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  }

  // Main WebGL Renderer Instance
  function createRenderer(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, alpha: false, powerPreference: 'high-performance' });
    if (!gl) {
      throw new Error('WebGL not supported');
    }

    // Compile Shaders
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh));
      }
      return sh;
    };
    const makeProgram = (vs, fs) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vs));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fs));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p));
      }
      return p;
    };

    // 1. Main 3D Lit + Fog + Optional Texture + Automotive Clearcoat Reflection Shader
    const mainVS = `
      attribute vec3 aPos;
      attribute vec3 aNorm;
      attribute vec3 aCol;
      attribute vec2 aUv;
      attribute vec2 aMat;
      uniform mat4 uProj;
      uniform mat4 uView;
      uniform mat4 uModel;
      varying vec3 vNorm;
      varying vec3 vCol;
      varying vec2 vUv;
      varying vec2 vMat;
      varying vec3 vWorldPos;
      varying float vDist;
      void main() {
        vec4 worldPos = uModel * vec4(aPos, 1.0);
        vec4 viewPos = uView * worldPos;
        gl_Position = uProj * viewPos;
        vNorm = normalize(mat3(uModel) * aNorm);
        vCol = aCol;
        vUv = aUv;
        vMat = aMat;
        vWorldPos = worldPos.xyz;
        vDist = length(viewPos.xyz);
      }
    `;
    const mainFS = `
      precision mediump float;
      varying vec3 vNorm;
      varying vec3 vCol;
      varying vec2 vUv;
      varying vec2 vMat;
      varying vec3 vWorldPos;
      varying float vDist;
      uniform vec3 uSunDir;
      uniform vec3 uCamPos;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyHorizon;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform float uUseTex;
      uniform float uCarMode;
      uniform float uAlpha;
      uniform vec3 uTint;
      uniform sampler2D uTex;
      void main() {
        vec3 base = vCol * uTint;
        if (uUseTex > 0.5) {
          base *= texture2D(uTex, vUv).rgb;
        }
        vec3 N = normalize(vNorm);
        vec3 L = normalize(uSunDir);
        float ndl = max(dot(N, L), 0.0);
        vec3 lit;

        if (uCarMode > 0.5) {
          float gloss = vMat.x;
          float metal = vMat.y;
          if (gloss > 1.45) {
            // Emissive headlights, rally lamps, & tail lights
            lit = base * 1.18;
          } else {
            vec3 V = normalize(uCamPos - vWorldPos);
            vec3 H = normalize(L + V);
            float ndv = max(dot(N, V), 0.0);
            float ndh = max(dot(N, H), 0.0);

            // Hemisphere sky/ground ambient bounce for sculptural 3D car panels
            float hemi = N.y * 0.5 + 0.5;
            vec3 ambCol = mix(vec3(0.28, 0.26, 0.24), mix(uSkyHorizon, uSkyTop, 0.42), hemi);
            vec3 diffuse = base * (ambCol * 0.78 + vec3(1.0, 0.97, 0.92) * (0.72 * ndl));

            // Analytical Sky/Horizon/Ground Environment Reflection (automotive clearcoat & glass!)
            vec3 R = reflect(-V, N);
            float rUp = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 envGround = vec3(0.22, 0.20, 0.18);
            vec3 envSky = mix(uSkyHorizon, uSkyTop, clamp(R.y * 1.6, 0.0, 1.0));
            vec3 envCol = mix(envGround, envSky, smoothstep(0.42, 0.58, rUp));

            // Fresnel Schlick clearcoat reflection (balanced so livery decals stay crisp & vivid!)
            float fresnel = pow(1.0 - ndv, 3.8);
            float reflAmt = clamp((0.06 + 0.56 * fresnel) * gloss * (0.42 + 0.58 * metal), 0.0, 0.76);

            // Crisp Blinn-Phong sun specular (broad metallic sheen + sharp clearcoat glint)
            float specSharp = pow(ndh, mix(14.0, 76.0, gloss)) * gloss * 0.88;
            float specBroad = pow(ndh, 12.0) * metal * 0.20;
            vec3 specCol = mix(vec3(1.0, 0.98, 0.94), base + vec3(0.3), metal * 0.40);

            lit = mix(diffuse, envCol, reflAmt) + specCol * (specSharp + specBroad);
          }
        } else {
          // Bright 90s arcade daylight ambient + crisp sunlight for world & road
          lit = base * (0.56 + 0.52 * ndl);
        }

        float fog = 1.0 - exp(-pow(vDist * uFogDensity, 1.55));
        vec3 finalCol = mix(lit, uFogColor, clamp(fog, 0.0, 0.92));
        gl_FragColor = vec4(finalCol, uAlpha);
      }
    `;
    const mainProg = makeProgram(mainVS, mainFS);

    // 2. Sky Gradient Backdrop Shader
    const skyVS = `
      attribute vec2 aPos;
      varying vec2 vPos;
      void main() {
        vPos = aPos;
        gl_Position = vec4(aPos, 0.999, 1.0);
      }
    `;
    const skyFS = `
      precision mediump float;
      varying vec2 vPos;
      uniform vec3 uSkyTop;
      uniform vec3 uSkyHorizon;
      uniform float uPitchOffset;
      void main() {
        float h = clamp((vPos.y * 0.5 + 0.5) - 0.42 + uPitchOffset, 0.0, 1.0);
        vec3 col = mix(uSkyHorizon, uSkyTop, pow(h, 0.65));
        gl_FragColor = vec4(col, 1.0);
      }
    `;
    const skyProg = makeProgram(skyVS, skyFS);

    // 3. Particle Point/Billboard Shader
    const partVS = `
      attribute vec3 aPos;
      attribute vec4 aCol;
      attribute float aSize;
      uniform mat4 uProj;
      uniform mat4 uView;
      uniform float uViewportH;
      varying vec4 vCol;
      void main() {
        vec4 vp = uView * vec4(aPos, 1.0);
        gl_Position = uProj * vp;
        float dist = max(1.5, -vp.z);
        gl_PointSize = clamp((aSize * uViewportH) / dist, 2.0, 72.0);
        vCol = aCol;
      }
    `;
    const partFS = `
      precision mediump float;
      varying vec4 vCol;
      void main() {
        vec2 c = gl_PointCoord - vec2(0.5);
        float r2 = dot(c, c);
        if (r2 > 0.25) discard;
        float soft = 1.0 - smoothstep(0.08, 0.25, r2);
        gl_FragColor = vec4(vCol.rgb, vCol.a * soft);
      }
    `;
    const partProg = makeProgram(partVS, partFS);

    // Upload Road Texture Atlas
    const atlasCanvas = createRoadAtlasCanvas();
    const roadTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, roadTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlasCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);

    // Fullscreen Sky Quad
    const skyBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);

    // Prebuild realistic sculpted meshes, 1024x1024 livery textures & custom alloy rims for all 4 vehicles + Ghost
    const RIM_COLORS = {
      comet_r4: [0.94, 0.78, 0.24], // Classic WRC Gold
      falke_16: [0.95, 0.96, 0.98], // Rally Tarmac White
      bronco_gt: [0.34, 0.37, 0.42], // Gunmetal Deep-Dish
      lynx_evo: [0.80, 0.84, 0.88]  // Brushed Titanium
    };
    const carMeshes = {};
    const carMeshesLOD = {};
    const wheelMeshes = {};
    const carTextures = {};
    for (const v of window.GRAVEL_DATA.VEHICLES) {
      carMeshes[v.id] = buildCarBodyMesh(gl, v.bodyColor, v.accentColor, false, v.id);
      carMeshesLOD[v.id] = buildCarBodyMesh(gl, v.bodyColor, v.accentColor, true, v.id);
      wheelMeshes[v.id] = buildWheelMesh(gl, RIM_COLORS[v.id] || [0.86, 0.86, 0.88]);

      const cCanvas = createCarAtlasCanvas(v);
      const cTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, cTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cCanvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
      carTextures[v.id] = cTex;
    }
    const ghostMesh = buildCarBodyMesh(gl, [0.22, 0.90, 1.0], [0.90, 1.0, 1.0], false, 'comet_r4');
    const defaultWheelMesh = wheelMeshes.comet_r4;
    const defaultCarTex = carTextures.comet_r4;
    const shadowMesh = buildUnitQuad(gl, 0.04, 0.05, 0.07);
    const brakeGlowMesh = buildUnitQuad(gl, 1.0, 0.14, 0.10);

    // Particle Ring Buffer (up to 360 live 3D particles)
    const MAX_PARTICLES = 360;
    const particles = [];
    const partPosArr = new Float32Array(MAX_PARTICLES * 3);
    const partColArr = new Float32Array(MAX_PARTICLES * 4);
    const partSizeArr = new Float32Array(MAX_PARTICLES);
    const partPosBuf = gl.createBuffer();
    const partColBuf = gl.createBuffer();
    const partSizeBuf = gl.createBuffer();

    // Dynamic Skid Marks Ring Buffer (up to 320 quads = 1920 vertices)
    const MAX_SKIDS = 320;
    let skidHead = 0;
    let skidCount = 0;
    const skidPosArr = new Float32Array(MAX_SKIDS * 6 * 3);
    const skidNormArr = new Float32Array(MAX_SKIDS * 6 * 3);
    const skidColArr = new Float32Array(MAX_SKIDS * 6 * 3);
    const skidPosBuf = gl.createBuffer();
    const skidNormBuf = gl.createBuffer();
    const skidColBuf = gl.createBuffer();
    let skidDirty = false;

    let stageMeshes = null;
    let stageMeta = window.GRAVEL_DATA.STAGES[0];

    const locMain = {
      aPos: gl.getAttribLocation(mainProg, 'aPos'),
      aNorm: gl.getAttribLocation(mainProg, 'aNorm'),
      aCol: gl.getAttribLocation(mainProg, 'aCol'),
      aUv: gl.getAttribLocation(mainProg, 'aUv'),
      aMat: gl.getAttribLocation(mainProg, 'aMat'),
      uProj: gl.getUniformLocation(mainProg, 'uProj'),
      uView: gl.getUniformLocation(mainProg, 'uView'),
      uModel: gl.getUniformLocation(mainProg, 'uModel'),
      uSunDir: gl.getUniformLocation(mainProg, 'uSunDir'),
      uCamPos: gl.getUniformLocation(mainProg, 'uCamPos'),
      uSkyTop: gl.getUniformLocation(mainProg, 'uSkyTop'),
      uSkyHorizon: gl.getUniformLocation(mainProg, 'uSkyHorizon'),
      uFogColor: gl.getUniformLocation(mainProg, 'uFogColor'),
      uFogDensity: gl.getUniformLocation(mainProg, 'uFogDensity'),
      uUseTex: gl.getUniformLocation(mainProg, 'uUseTex'),
      uCarMode: gl.getUniformLocation(mainProg, 'uCarMode'),
      uAlpha: gl.getUniformLocation(mainProg, 'uAlpha'),
      uTint: gl.getUniformLocation(mainProg, 'uTint'),
      uTex: gl.getUniformLocation(mainProg, 'uTex')
    };

    const locSky = {
      aPos: gl.getAttribLocation(skyProg, 'aPos'),
      uSkyTop: gl.getUniformLocation(skyProg, 'uSkyTop'),
      uSkyHorizon: gl.getUniformLocation(skyProg, 'uSkyHorizon'),
      uPitchOffset: gl.getUniformLocation(skyProg, 'uPitchOffset')
    };

    const locPart = {
      aPos: gl.getAttribLocation(partProg, 'aPos'),
      aCol: gl.getAttribLocation(partProg, 'aCol'),
      aSize: gl.getAttribLocation(partProg, 'aSize'),
      uProj: gl.getUniformLocation(partProg, 'uProj'),
      uView: gl.getUniformLocation(partProg, 'uView'),
      uViewportH: gl.getUniformLocation(partProg, 'uViewportH')
    };

    const identityM = M4.identity(M4.create());
    const projM = M4.create();
    const viewM = M4.create();
    const modelM = M4.create();

    function drawMesh(mesh, mMat, alpha = 1.0, tint = [1, 1, 1], carMode = false, forceNoTex = false) {
      gl.uniformMatrix4fv(locMain.uModel, false, mMat);
      gl.uniform1f(locMain.uUseTex, (mesh.textured && !forceNoTex) ? 1.0 : 0.0);
      gl.uniform1f(locMain.uCarMode, carMode ? 1.0 : 0.0);
      gl.uniform1f(locMain.uAlpha, alpha);
      gl.uniform3fv(locMain.uTint, tint);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
      gl.enableVertexAttribArray(locMain.aPos);
      gl.vertexAttribPointer(locMain.aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normBuf);
      gl.enableVertexAttribArray(locMain.aNorm);
      gl.vertexAttribPointer(locMain.aNorm, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.colBuf);
      gl.enableVertexAttribArray(locMain.aCol);
      gl.vertexAttribPointer(locMain.aCol, 3, gl.FLOAT, false, 0, 0);

      if (mesh.textured && mesh.uvBuf && !forceNoTex) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuf);
        gl.enableVertexAttribArray(locMain.aUv);
        gl.vertexAttribPointer(locMain.aUv, 2, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(locMain.aUv);
        gl.vertexAttrib2f(locMain.aUv, 0.5, 0.5);
      }

      if (mesh.hasMat && mesh.matBuf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.matBuf);
        gl.enableVertexAttribArray(locMain.aMat);
        gl.vertexAttribPointer(locMain.aMat, 2, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(locMain.aMat);
        gl.vertexAttrib2f(locMain.aMat, 0.5, 0.2);
      }

      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    }

    function loadTrack(track) {
      // Free previous buffers if present
      if (stageMeshes) {
        for (const m of [stageMeshes.road, stageMeshes.world]) {
          gl.deleteBuffer(m.posBuf);
          gl.deleteBuffer(m.normBuf);
          gl.deleteBuffer(m.colBuf);
          if (m.uvBuf) gl.deleteBuffer(m.uvBuf);
          if (m.matBuf) gl.deleteBuffer(m.matBuf);
        }
      }
      stageMeta = track.stageMeta;
      stageMeshes = buildStageMeshes(gl, track);
      particles.length = 0;
      skidHead = 0;
      skidCount = 0;
      skidDirty = true;
    }

    function spawnParticle(x, y, z, vx, vy, vz, rgb, size, life) {
      if (particles.length >= MAX_PARTICLES) particles.shift();
      particles.push({ x, y, z, vx, vy, vz, r: rgb[0], g: rgb[1], b: rgb[2], size, life, maxLife: life });
    }

    function addSkidQuad(x0, y0, z0, x1, y1, z1, rx, rz, width, rgb) {
      const hw = width * 0.5;
      const base = skidHead * 18;
      const a0 = [x0 - rx * hw, y0 + 0.04, z0 - rz * hw];
      const a1 = [x0 + rx * hw, y0 + 0.04, z0 + rz * hw];
      const b1 = [x1 + rx * hw, y1 + 0.04, z1 + rz * hw];
      const b0 = [x1 - rx * hw, y1 + 0.04, z1 - rz * hw];
      const verts = [...a0, ...a1, ...b1, ...a0, ...b1, ...b0];
      for (let k = 0; k < 18; k++) skidPosArr[base + k] = verts[k];
      for (let k = 0; k < 6; k++) {
        skidNormArr[base + k * 3 + 0] = 0;
        skidNormArr[base + k * 3 + 1] = 1;
        skidNormArr[base + k * 3 + 2] = 0;
        skidColArr[base + k * 3 + 0] = rgb[0];
        skidColArr[base + k * 3 + 1] = rgb[1];
        skidColArr[base + k * 3 + 2] = rgb[2];
      }
      skidHead = (skidHead + 1) % MAX_SKIDS;
      if (skidCount < MAX_SKIDS) skidCount++;
      skidDirty = true;
    }

    function updateParticles(dt) {
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.life -= dt;
        if (p.life <= 0) {
          particles.splice(i, 1);
          continue;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy -= 4.2 * dt; // light dust gravity
        p.size += dt * 1.4;
      }
    }

    function renderCar(car, camPos, hideOwnBody = false) {
      const dx = car.x - camPos[0];
      const dy = car.y - camPos[1];
      const dz = car.z - camPos[2];
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 340) return;

      const isGhost = !!car.isGhost;
      const useLOD = !isGhost && dist > 72 && !car.isPlayer;

      // Ground shadow under car (if not ghost and reasonably close)
      if (!isGhost && dist < 115 && !hideOwnBody) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        M4.fromTRS(modelM, car.x, car.groundY + 0.045, car.z, car.yaw, car.groundPitch || 0, car.groundBank || 0, 2.28, 1.0, 4.48);
        drawMesh(shadowMesh, modelM, 0.48, [1, 1, 1], false);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      if (hideOwnBody) return;

      if (isGhost) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      }

      // Bind this vehicle's 1024x1024 WRC Livery & Detail Texture Atlas!
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, carTextures[car.vehicleId] || defaultCarTex);
      gl.uniform1i(locMain.uTex, 0);

      // Main sculpted UV-textured metallic car body with suspension heave, pitch, roll
      const bodyMesh = isGhost ? ghostMesh : (useLOD ? carMeshesLOD[car.vehicleId] : carMeshes[car.vehicleId]);
      M4.fromTRS(
        modelM,
        car.x,
        car.y + (car.suspHeave || 0),
        car.z,
        car.yaw,
        (car.pitch || 0) + (car.suspPitch || 0),
        (car.roll || 0) + (car.suspRoll || 0),
        1, 1, 1
      );
      const tint = isGhost ? [0.22, 0.90, 1.0] : (car.damageFlash > 0 ? [1.25, 0.85, 0.85] : [1, 1, 1]);
      drawMesh(bodyMesh, modelM, isGhost ? 0.42 : 1.0, tint, !isGhost, isGhost);

      // 4 Realistic UV-Textured Rally Tread Wheels with 6-Spoke Alloy Rims & Red Brake Calipers
      if (!useLOD && !isGhost) {
        const cy = Math.cos(car.yaw), sy = Math.sin(car.yaw);
        const wMesh = wheelMeshes[car.vehicleId] || defaultWheelMesh;
        const wheelOffsets = [
          [-0.90, 0.36, -1.30, true],
          [ 0.90, 0.36, -1.30, true],
          [-0.91, 0.36,  1.26, false],
          [ 0.91, 0.36,  1.26, false]
        ];
        for (let w = 0; w < 4; w++) {
          const [lx, ly, lz, isFront] = wheelOffsets[w];
          const wx = car.x + lx * cy - lz * sy;
          const wz = car.z + lx * sy + lz * cy;
          const wy = car.y + ly + (car.wheelDrop ? car.wheelDrop[w] : 0);
          const steerYaw = car.yaw + (isFront ? (car.steerVisual || 0) * 0.45 : 0);
          M4.fromTRS(modelM, wx, wy, wz, steerYaw, -(car.wheelSpin || 0), 0, 1, 1, 1);
          drawMesh(wMesh, modelM, 1.0, [1, 1, 1], true, false);
        }

        // Bright glowing dual brake light clusters when braking
        if (car.braking) {
          const tailDist = car.vehicleId === 'falke_16' ? 1.89 : (car.vehicleId === 'bronco_gt' ? 2.17 : 2.11);
          for (const side of [-0.56, 0.56]) {
            const rx = car.x + side * cy - tailDist * sy;
            const rz = car.z + side * sy + tailDist * cy;
            M4.fromTRS(modelM, rx, car.y + 0.69 + (car.suspHeave || 0), rz, car.yaw, Math.PI * 0.5, 0, 0.48, 1.0, 0.16);
            drawMesh(brakeGlowMesh, modelM, 1.0, [1.5, 0.25, 0.2], false);
          }
        }
      }

      if (isGhost) {
        gl.disable(gl.BLEND);
      }
    }

    function renderViewport(vp, cars, ghostCar) {
      const { x, y, w, h, camPos, camTarget, fovDeg, hidePlayerBody } = vp;
      gl.viewport(x, y, w, h);
      gl.scissor(x, y, w, h);
      gl.enable(gl.SCISSOR_TEST);
      gl.clear(gl.DEPTH_BUFFER_BIT);

      // 1. Sky backdrop
      gl.disable(gl.DEPTH_TEST);
      gl.useProgram(skyProg);
      gl.bindBuffer(gl.ARRAY_BUFFER, skyBuf);
      gl.enableVertexAttribArray(locSky.aPos);
      gl.vertexAttribPointer(locSky.aPos, 2, gl.FLOAT, false, 0, 0);
      gl.uniform3fv(locSky.uSkyTop, stageMeta.skyTop);
      gl.uniform3fv(locSky.uSkyHorizon, stageMeta.skyHorizon);
      const camDy = camTarget[1] - camPos[1];
      const camDistXZ = Math.hypot(camTarget[0] - camPos[0], camTarget[2] - camPos[2]) || 1;
      gl.uniform1f(locSky.uPitchOffset, -(camDy / camDistXZ) * 0.35);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      if (!stageMeshes) return;

      // 2. 3D Scene
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.useProgram(mainProg);

      M4.perspective(projM, (fovDeg * Math.PI) / 180, w / Math.max(1, h), 0.35, 420.0);
      M4.lookAt(viewM, camPos[0], camPos[1], camPos[2], camTarget[0], camTarget[1], camTarget[2], 0, 1, 0);

      gl.uniformMatrix4fv(locMain.uProj, false, projM);
      gl.uniformMatrix4fv(locMain.uView, false, viewM);
      gl.uniform3fv(locMain.uSunDir, stageMeta.sunDir);
      gl.uniform3fv(locMain.uCamPos, camPos);
      gl.uniform3fv(locMain.uSkyTop, stageMeta.skyTop);
      gl.uniform3fv(locMain.uSkyHorizon, stageMeta.skyHorizon);
      gl.uniform3fv(locMain.uFogColor, stageMeta.fogColor);
      gl.uniform1f(locMain.uFogDensity, stageMeta.fogDensity);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, roadTex);
      gl.uniform1i(locMain.uTex, 0);

      // Draw Road & World
      drawMesh(stageMeshes.world, identityM, 1.0, [1, 1, 1], false);
      drawMesh(stageMeshes.road, identityM, 1.0, [1, 1, 1], false);

      // Draw Skid Marks
      if (skidCount > 0) {
        if (skidDirty) {
          gl.bindBuffer(gl.ARRAY_BUFFER, skidPosBuf);
          gl.bufferData(gl.ARRAY_BUFFER, skidPosArr, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, skidNormBuf);
          gl.bufferData(gl.ARRAY_BUFFER, skidNormArr, gl.DYNAMIC_DRAW);
          gl.bindBuffer(gl.ARRAY_BUFFER, skidColBuf);
          gl.bufferData(gl.ARRAY_BUFFER, skidColArr, gl.DYNAMIC_DRAW);
          skidDirty = false;
        }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);
        drawMesh({ count: skidCount * 6, posBuf: skidPosBuf, normBuf: skidNormBuf, colBuf: skidColBuf, uvBuf: null, textured: false }, identityM, 0.58);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      // Draw Cars
      for (const car of cars) {
        renderCar(car, camPos, hidePlayerBody && car.id === vp.ownerId);
      }
      if (ghostCar && ghostCar.visible) {
        renderCar(ghostCar, camPos, false);
      }

      // 3. Draw 3D Particles (dust, snow, water spray, smoke)
      if (particles.length > 0) {
        for (let i = 0; i < particles.length; i++) {
          const p = particles[i];
          const ratio = p.life / p.maxLife;
          partPosArr[i * 3 + 0] = p.x;
          partPosArr[i * 3 + 1] = p.y;
          partPosArr[i * 3 + 2] = p.z;
          partColArr[i * 4 + 0] = p.r;
          partColArr[i * 4 + 1] = p.g;
          partColArr[i * 4 + 2] = p.b;
          partColArr[i * 4 + 3] = ratio * 0.68;
          partSizeArr[i] = p.size;
        }
        gl.useProgram(partProg);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.depthMask(false);

        gl.uniformMatrix4fv(locPart.uProj, false, projM);
        gl.uniformMatrix4fv(locPart.uView, false, viewM);
        gl.uniform1f(locPart.uViewportH, h);

        gl.bindBuffer(gl.ARRAY_BUFFER, partPosBuf);
        gl.bufferData(gl.ARRAY_BUFFER, partPosArr.subarray(0, particles.length * 3), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(locPart.aPos);
        gl.vertexAttribPointer(locPart.aPos, 3, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, partColBuf);
        gl.bufferData(gl.ARRAY_BUFFER, partColArr.subarray(0, particles.length * 4), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(locPart.aCol);
        gl.vertexAttribPointer(locPart.aCol, 4, gl.FLOAT, false, 0, 0);

        gl.bindBuffer(gl.ARRAY_BUFFER, partSizeBuf);
        gl.bufferData(gl.ARRAY_BUFFER, partSizeArr.subarray(0, particles.length), gl.DYNAMIC_DRAW);
        gl.enableVertexAttribArray(locPart.aSize);
        gl.vertexAttribPointer(locPart.aSize, 1, gl.FLOAT, false, 0, 0);

        gl.drawArrays(gl.POINTS, 0, particles.length);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }

      gl.disable(gl.SCISSOR_TEST);
    }

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(320, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(240, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      return { w, h };
    }

    return {
      loadTrack,
      spawnParticle,
      addSkidQuad,
      updateParticles,
      renderViewport,
      resize
    };
  }

  return { createRenderer };
})();
