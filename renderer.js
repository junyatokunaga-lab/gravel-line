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

  // Geometry builder helper for batching colored triangles with normals & optional material/UV
  class MeshBuilder {
    constructor(textured = false, hasMat = false) {
      this.textured = textured;
      this.hasMat = hasMat;
      this.pos = [];
      this.norm = [];
      this.col = [];
      this.uv = [];
    }
    addTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, ua = 0, va = 0, ub = 0, vb = 0, uc = 0, vc = 0) {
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
      if (this.textured || this.hasMat) this.uv.push(ua, va, ub, vb, uc, vc);
    }
    addTriN(ax, ay, az, nax, nay, naz, bx, by, bz, nbx, nby, nbz, cx, cy, cz, ncx, ncy, ncz, r, g, b, m0 = 0.85, m1 = 0.5) {
      this.pos.push(ax, ay, az, bx, by, bz, cx, cy, cz);
      this.norm.push(nax, nay, naz, nbx, nby, nbz, ncx, ncy, ncz);
      this.col.push(r, g, b, r, g, b, r, g, b);
      if (this.textured || this.hasMat) this.uv.push(m0, m1, m0, m1, m0, m1);
    }
    addQuad(ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, r, g, b, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
      if (this.hasMat && !this.textured) {
        // When hasMat=true, u0=gloss, v0=metallic for all 4 corners
        this.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, u0, v0, u0, v0, u0, v0);
        this.addTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, u0, v0, u0, v0, u0, v0);
      } else {
        this.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, r, g, b, u0, v0, u1, v0, u1, v1);
        this.addTri(ax, ay, az, cx, cy, cz, dx, dy, dz, r, g, b, u0, v0, u1, v1, u0, v1);
      }
    }
    // Smooth-shaded 2D vertex grid (rows x cols) for realistic curved automotive panels!
    // grid[row][col] = { p:[x,y,z], c:[r,g,b] (optional), m:[gloss,metal] (optional) }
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
        this.pos.push(cell.p[0], cell.p[1], cell.p[2]);
        this.norm.push(n[0], n[1], n[2]);
        this.col.push(col[0], col[1], col[2]);
        if (this.textured || this.hasMat) this.uv.push(mat[0], mat[1]);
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
    addBox(cx, cy, cz, sx, sy, sz, r, g, b, yaw = 0, gloss = 0.5, metal = 0.2) {
      const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const tf = (lx, ly, lz) => [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
      const p0 = tf(-hx, -hy,  hz), p1 = tf( hx, -hy,  hz), p2 = tf( hx,  hy,  hz), p3 = tf(-hx,  hy,  hz);
      const p4 = tf(-hx, -hy, -hz), p5 = tf( hx, -hy, -hz), p6 = tf( hx,  hy, -hz), p7 = tf(-hx,  hy, -hz);
      this.addQuad(...p0, ...p1, ...p2, ...p3, r, g, b, gloss, metal);
      this.addQuad(...p5, ...p4, ...p7, ...p6, r, g, b, gloss, metal);
      this.addQuad(...p1, ...p5, ...p6, ...p2, r * 0.94, g * 0.94, b * 0.94, gloss, metal);
      this.addQuad(...p4, ...p0, ...p3, ...p7, r * 0.94, g * 0.94, b * 0.94, gloss, metal);
      this.addQuad(...p3, ...p2, ...p6, ...p7, Math.min(1, r * 1.06), Math.min(1, g * 1.06), Math.min(1, b * 1.06), gloss, metal);
      this.addQuad(...p4, ...p5, ...p1, ...p0, r * 0.72, g * 0.72, b * 0.72, gloss, metal);
    }
    // Cylinder along X or Z axis (used for exhausts, rally lamps, wheel barrels)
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
      if (this.textured || this.hasMat) {
        uvBuf = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.uv), gl.STATIC_DRAW);
      }
      return { count, posBuf, normBuf, colBuf, uvBuf, textured: this.textured, hasMat: this.hasMat };
    }
  }

  // Build Realistic Sculpted 3D Rally Car Body Mesh (distinct real-car silhouettes per vehicle!)
  // Local coords: Front = -Z, Rear = +Z, Right = +X, Up = +Y
  function buildCarBodyMesh(gl, bodyRGB, accentRGB, simplified = false, vehicleId = 'comet_r4') {
    const mb = new MeshBuilder(false, true);
    const [br, bg, bb] = bodyRGB;
    const [ar, ag, ab] = accentRGB;
    const paintMat = [0.92, 0.58];
    const glassMat = [1.00, 0.90];
    const trimMat = [0.18, 0.08];
    const chromeMat = [0.96, 0.92];
    const glowMat = [1.80, 0.00]; // emissive flag > 1.4 in fragment shader

    const isHatch = vehicleId === 'falke_16';
    const isCoupe = vehicleId === 'bronco_gt';
    const isEvo = vehicleId === 'lynx_evo';

    // Simplified LOD mesh for distant rivals (still sleekly sloped, not a brick!)
    if (simplified) {
      const stations = [
        { z: -2.10, yBot: 0.28, yBelt: 0.58, yTop: 0.62, wBot: 0.80, wBelt: 0.86, wTop: 0.66 },
        { z: -1.10, yBot: 0.26, yBelt: 0.80, yTop: 0.84, wBot: 0.94, wBelt: 0.92, wTop: 0.72 },
        { z: -0.35, yBot: 0.26, yBelt: 0.84, yTop: 1.32, wBot: 0.94, wBelt: 0.90, wTop: 0.64 },
        { z:  0.85, yBot: 0.26, yBelt: 0.86, yTop: 1.30, wBot: 0.94, wBelt: 0.91, wTop: 0.64 },
        { z:  1.45, yBot: 0.28, yBelt: 0.90, yTop: isHatch ? 1.24 : 0.94, wBot: 0.92, wBelt: 0.91, wTop: 0.72 },
        { z:  2.05, yBot: 0.34, yBelt: 0.82, yTop: 0.86, wBot: 0.82, wBelt: 0.85, wTop: 0.66 }
      ];
      const grid = stations.map(st => [
        { p: [-st.wBot, st.yBot, st.z] },
        { p: [-st.wBelt, st.yBelt, st.z] },
        { p: [-st.wTop, st.yTop, st.z] },
        { p: [ st.wTop, st.yTop, st.z] },
        { p: [ st.wBelt, st.yBelt, st.z] },
        { p: [ st.wBot, st.yBot, st.z] }
      ]);
      mb.addSmoothGrid(grid, [br, bg, bb], paintMat, true);
      mb.addBox(0, 1.24, 1.88, 1.72, 0.08, 0.30, ar, ag, ab, 0, 0.75, 0.35);
      return mb.upload(gl);
    }

    // 1. SCULPTED LOWER BODY SHELL (11 smooth longitudinal cross-sections from nose to tail!)
    // Each station defines realistic bumper taper, sloped hood crown, tumblehome side curves, and haunches
    const noseZ = isHatch ? -2.02 : (isCoupe ? -2.24 : -2.16);
    const tailZ = isHatch ?  1.86 : (isCoupe ?  2.14 :  2.08);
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

    const lowerGrid = bodyStations.map((st, idx) => {
      // Racing livery accent stripe along hood center & lower side doors!
      const isHood = idx >= 1 && idx <= 4;
      const isSideStripe = idx >= 2 && idx <= 8;
      const hoodCenterCol = isCoupe ? [0.13, 0.14, 0.16] : (isEvo ? [0.16, 0.18, 0.20] : [br, bg, bb]);
      const sideCol = isSideStripe ? [br * 0.92 + ar * 0.08, bg * 0.92 + ag * 0.08, bb * 0.92 + ab * 0.08] : [br, bg, bb];
      const sillCol = [0.14, 0.15, 0.18];
      return [
        { p: [-st.wBot,   st.yBot,   st.z], c: sillCol, m: trimMat },
        { p: [-st.wMid,   st.yMid,   st.z], c: sideCol, m: paintMat },
        { p: [-st.wBelt,  st.yBelt,  st.z], c: [br, bg, bb], m: paintMat },
        { p: [-st.wCrown, st.yCrown, st.z], c: [br, bg, bb], m: paintMat },
        { p: [0,          st.yCrown + (isHood ? 0.04 : 0.02), st.z], c: isHood ? hoodCenterCol : [br, bg, bb], m: paintMat },
        { p: [ st.wCrown, st.yCrown, st.z], c: [br, bg, bb], m: paintMat },
        { p: [ st.wBelt,  st.yBelt,  st.z], c: [br, bg, bb], m: paintMat },
        { p: [ st.wMid,   st.yMid,   st.z], c: sideCol, m: paintMat },
        { p: [ st.wBot,   st.yBot,   st.z], c: sillCol, m: trimMat }
      ];
    });
    mb.addSmoothGrid(lowerGrid, [br, bg, bb], paintMat, true);

    // Front & Rear End Caps (closing nose & tail cleanly)
    const stF = bodyStations[0], stR = bodyStations[bodyStations.length - 1];
    mb.addQuad(-stF.wBot, stF.yBot, stF.z, stF.wBot, stF.yBot, stF.z, stF.wBelt, stF.yBelt, stF.z, -stF.wBelt, stF.yBelt, stF.z, 0.12, 0.13, 0.16, 0.25, 0.1);
    mb.addQuad(stR.wBot, stR.yBot, stR.z, -stR.wBot, stR.yBot, stR.z, -stR.wBelt, stR.yBelt, stR.z, stR.wBelt, stR.yBelt, stR.z, br * 0.78, bg * 0.78, bb * 0.78, 0.85, 0.45);
    // Flat dark undertray
    mb.addQuad(-0.82, 0.22, tailZ - 0.1, 0.82, 0.22, tailZ - 0.1, 0.82, 0.22, noseZ + 0.1, -0.82, 0.22, noseZ + 0.1, 0.08, 0.09, 0.11, 0.1, 0.0);

    // 2. RAKED GREENHOUSE / CABIN (Smooth curved tinted glass + crowned painted roof!)
    const cabFrontZ = isCoupe ? -0.62 : (isHatch ? -0.82 : -0.76);
    const roofStartZ = isCoupe ? 0.02 : (isHatch ? -0.18 : -0.14);
    const roofEndZ = isHatch ? 1.38 : (isCoupe ? 0.82 : 0.94);
    const cabBackZ = isHatch ? 1.76 : (isCoupe ? 1.82 : 1.56);
    const roofH = isCoupe ? 1.28 : (isHatch ? 1.38 : 1.36);

    const glassCol = [0.07, 0.11, 0.16];
    const cabinStations = [
      { z: cabFrontZ,  y0: 0.84, y1: 0.88, w0: 0.82, w1: 0.76, c: glassCol, m: glassMat },
      { z: roofStartZ, y0: 0.86, y1: roofH, w0: 0.82, w1: 0.62, c: glassCol, m: glassMat },
      { z: (roofStartZ + roofEndZ) * 0.5, y0: 0.87, y1: roofH + 0.04, w0: 0.83, w1: 0.63, c: glassCol, m: glassMat },
      { z: roofEndZ,   y0: 0.90, y1: roofH, w0: 0.83, w1: 0.61, c: glassCol, m: glassMat },
      { z: cabBackZ,   y0: 0.91, y1: isHatch ? 0.96 : 0.93, w0: 0.81, w1: 0.72, c: glassCol, m: glassMat }
    ];
    // Glass wrap around cabin sides + windshield + rear window
    const glassGrid = cabinStations.map(st => [
      { p: [-st.w0, st.y0, st.z], c: glassCol, m: glassMat },
      { p: [-st.w1, st.y1, st.z], c: glassCol, m: glassMat },
      { p: [0,      st.y1 + 0.03, st.z], c: glassCol, m: glassMat },
      { p: [ st.w1, st.y1, st.z], c: glassCol, m: glassMat },
      { p: [ st.w0, st.y0, st.z], c: glassCol, m: glassMat }
    ]);
    mb.addSmoothGrid(glassGrid, glassCol, glassMat, true);

    // Painted Crowned Roof Panel sitting cleanly atop the greenhouse
    const roofStations = [
      { z: roofStartZ - 0.02, y: roofH + 0.008, w: 0.61 },
      { z: (roofStartZ + roofEndZ) * 0.5, y: roofH + 0.052, w: 0.62 },
      { z: roofEndZ + 0.02, y: roofH + 0.008, w: 0.60 }
    ];
    const roofGrid = roofStations.map(st => [
      { p: [-st.w, st.y - 0.015, st.z] },
      { p: [-st.w * 0.45, st.y + 0.012, st.z] },
      { p: [0, st.y + 0.022, st.z] },
      { p: [ st.w * 0.45, st.y + 0.012, st.z] },
      { p: [ st.w, st.y - 0.015, st.z] }
    ]);
    mb.addSmoothGrid(roofGrid, [br, bg, bb], paintMat, true);

    // Painted A-Pillars, B-Pillars & C-Pillars framing the glass realistically!
    for (const side of [-1, 1]) {
      // Sloped A-pillar strut
      const ax0 = side * 0.80, ay0 = 0.85, az0 = cabFrontZ + 0.02;
      const ax1 = side * 0.61, ay1 = roofH, az1 = roofStartZ;
      mb.addQuad(
        ax0 - side * 0.04, ay0, az0, ax0 + side * 0.02, ay0, az0,
        ax1 + side * 0.02, ay1, az1, ax1 - side * 0.04, ay1, az1,
        br, bg, bb, 0.90, 0.55
      );
      // C-pillar sail panel
      const cx0 = side * 0.81, cy0 = 0.90, cz0 = cabBackZ - 0.06;
      const cx1 = side * 0.60, cy1 = roofH, cz1 = roofEndZ;
      mb.addQuad(
        cx0 - side * 0.04, cy0, cz0, cx0 + side * 0.03, cy0, cz0,
        cx1 + side * 0.03, cy1, cz1, cx1 - side * 0.04, cy1, cz1,
        br, bg, bb, 0.90, 0.55
      );
      // Dark B-pillar vertical divider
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
        const ang = (i / archSegs) * Math.PI; // 0 (front) to PI (rear)
        const cz = az - Math.cos(ang) * rOut;
        const cy = 0.34 + Math.sin(ang) * rOut;
        const iz = az - Math.cos(ang) * rIn;
        const iy = 0.34 + Math.sin(ang) * rIn;
        archGrid.push([
          { p: [innerX, cy + 0.03, cz], c: [br, bg, bb], m: paintMat },
          { p: [outerX, cy, cz], c: [br * 0.98, bg * 0.98, bb * 0.98], m: paintMat },
          { p: [outerX - side * 0.03, iy, iz], c: [0.10, 0.11, 0.13], m: trimMat }
        ]);
      }
      mb.addSmoothGrid(archGrid, [br, bg, bb], paintMat, side > 0);
      // Dark inner wheel well cavity box
      mb.addBox(side * 0.78, 0.44, az, 0.34, 0.48, 0.78, 0.06, 0.07, 0.08, 0, 0.08, 0.0);
    }

    // 4. FRONT BUMPER SPLITTER, RECESSED GRILLE, INTERCOOLER & HEADLIGHTS
    // Carbon front lip splitter
    mb.addBox(0, 0.21, noseZ + 0.08, 1.76, 0.06, 0.34, 0.12, 0.13, 0.15, 0, 0.25, 0.15);
    // Lower bumper intercooler recess + silver aluminum intercooler core!
    mb.addBox(0, 0.34, noseZ + 0.02, 1.08, 0.20, 0.08, 0.06, 0.07, 0.08, 0, 0.1, 0.0);
    mb.addBox(0, 0.34, noseZ + 0.04, 0.92, 0.15, 0.06, 0.74, 0.78, 0.84, 0, 0.85, 0.85);
    // Upper radiator grille with accent trim bar
    mb.addBox(0, 0.55, noseZ + 0.04, 0.84, 0.12, 0.08, 0.08, 0.09, 0.11, 0, 0.2, 0.1);
    mb.addBox(0, 0.55, noseZ + 0.01, 0.78, 0.025, 0.05, ar, ag, ab, 0, 0.9, 0.6);

    // Sleek angled headlight clusters (dark housing + bright LED/halogen reflectors + amber corners)
    for (const side of [-1, 1]) {
      mb.addBox(side * 0.62, 0.57, noseZ + 0.08, 0.42, 0.13, 0.14, 0.14, 0.16, 0.20, side * 0.18, 0.9, 0.7);
      mb.addBox(side * 0.58, 0.57, noseZ + 0.02, 0.30, 0.09, 0.05, 1.0, 0.98, 0.90, side * 0.18, 1.8, 0.0);
      mb.addBox(side * 0.78, 0.56, noseZ + 0.08, 0.10, 0.09, 0.08, 1.0, 0.62, 0.08, side * 0.22, 1.6, 0.0);
      // Fog lamps in bumper corners
      mb.addCylZ(side * 0.68, 0.35, noseZ + 0.02, noseZ + 0.10, 0.075, 0.075, 10, 1.0, 0.95, 0.72, 1.7, 0.0);
    }

    // Rally 4-Lamp Hood Pod (classic WRC night-stage silhouette on Comet R4 & Lynx Evo!)
    if (!isCoupe) {
      mb.addBox(0, 0.74, noseZ + 0.26, 0.86, 0.15, 0.22, 0.14, 0.15, 0.18, 0, 0.6, 0.3);
      for (const lx of [-0.30, -0.10, 0.10, 0.30]) {
        mb.addCylZ(lx, 0.74, noseZ + 0.13, noseZ + 0.24, 0.078, 0.082, 10, 1.0, 0.97, 0.82, 1.8, 0.0);
      }
    }

    // 5. HOOD SCOOP / VENTS, SIDE MIRRORS, LIVERY FLASHES & ROOF SCOOP
    if (isEvo) {
      // Carbon hood louvers + front aero canards
      mb.addBox(0, 0.86, -1.24, 0.74, 0.04, 0.42, 0.12, 0.13, 0.15, 0, 0.35, 0.2);
      for (const side of [-1, 1]) {
        mb.addBox(side * 0.92, 0.34, noseZ + 0.20, 0.16, 0.03, 0.22, 0.12, 0.13, 0.15, side * -0.25, 0.3, 0.1);
      }
    } else if (!isHatch) {
      // Sculpted WRC Turbo Intercooler Hood Scoop
      mb.addBox(0, 0.89, -1.22, 0.56, 0.09, 0.46, br, bg, bb, 0, 0.92, 0.58);
      mb.addBox(0, 0.88, -1.45, 0.46, 0.06, 0.04, 0.08, 0.09, 0.10, 0, 0.1, 0.0);
    }

    // Racing accent stripes along hood & doors
    mb.addBox(0, 0.83, -1.36, isCoupe ? 0.38 : 0.26, 0.025, 1.25, ar, ag, ab, 0, 0.92, 0.55);
    for (const side of [-1, 1]) {
      // Side rally racing stripe & number panel
      mb.addBox(side * 0.965, 0.63, 0.02, 0.02, 0.14, 2.35, ar, ag, ab, 0, 0.90, 0.50);
      mb.addBox(side * 0.968, 0.66, -0.05, 0.02, 0.24, 0.44, 0.96, 0.96, 0.98, 0, 0.85, 0.20);
      // Carbon side skirts
      mb.addBox(side * 0.95, 0.21, 0.0, 0.10, 0.06, 1.72, 0.12, 0.13, 0.15, 0, 0.25, 0.1);
      // Sculpted aerodynamic side mirrors on stalks!
      mb.addBox(side * 0.92, 0.92, cabFrontZ + 0.22, 0.16, 0.04, 0.06, 0.12, 0.13, 0.15, 0, 0.4, 0.2);
      mb.addBox(side * 1.02, 0.95, cabFrontZ + 0.24, 0.18, 0.11, 0.12, br, bg, bb, side * -0.15, 0.92, 0.58);
      // Rally mudflaps behind rear wheels
      mb.addBox(side * 0.84, 0.22, 1.72, 0.32, 0.24, 0.035, ar, ag, ab, 0, 0.35, 0.05);
    }

    // Roof Rally Air Scoop & Whip Antenna
    mb.addBox(0, roofH + 0.07, roofStartZ + 0.18, 0.30, 0.08, 0.28, ar, ag, ab, 0, 0.9, 0.5);
    mb.addBox(0, roofH + 0.18, roofEndZ - 0.12, 0.02, 0.28, 0.02, 0.16, 0.17, 0.19, 0, 0.4, 0.3);

    // 6. SCULPTED REAR WING, TAIL LIGHT CLUSTERS, DIFFUSER & TWIN EXHAUST
    const wingZ = isHatch ? 1.56 : tailZ - 0.16;
    const wingY = isHatch ? roofH + 0.06 : 1.24;
    const wingSpan = isHatch ? 1.48 : 1.76;
    // Wing pylons
    for (const side of [-1, 1]) {
      mb.addBox(side * (wingSpan * 0.38), (0.92 + wingY) * 0.5, wingZ, 0.05, wingY - 0.88, 0.28, 0.14, 0.15, 0.18, 0, 0.5, 0.3);
      // Sculpted aerodynamic endplates
      mb.addBox(side * (wingSpan * 0.5), wingY, wingZ + 0.02, 0.04, 0.24, 0.38, br, bg, bb, 0, 0.92, 0.58);
    }
    // Main airfoil wing blade + upper gurney flap
    mb.addBox(0, wingY + 0.03, wingZ, wingSpan, 0.055, 0.32, isEvo ? 0.14 : ar, isEvo ? 0.15 : ag, isEvo ? 0.18 : ab, 0, 0.92, 0.55);
    if (!isHatch) {
      mb.addBox(0, wingY - 0.11, wingZ + 0.02, wingSpan * 0.74, 0.035, 0.22, br, bg, bb, 0, 0.9, 0.55);
    }

    // Wrap-around Multi-Element Rear Tail Lights + Rear Plate
    for (const side of [-1, 1]) {
      mb.addBox(side * 0.58, 0.72, tailZ - 0.03, 0.44, 0.15, 0.09, 0.78, 0.08, 0.08, side * -0.12, 1.55, 0.1);
      mb.addBox(side * 0.44, 0.68, tailZ - 0.01, 0.14, 0.05, 0.05, 0.95, 0.96, 0.98, 0, 1.2, 0.2); // reverse lamp
    }
    // Rear license / rally plate
    mb.addBox(0, 0.62, tailZ - 0.02, 0.40, 0.13, 0.04, 0.96, 0.96, 0.94, 0, 0.7, 0.1);

    // Rear Carbon Diffuser with 4 Vertical Fins + Twin Chrome Exhaust Tips!
    mb.addBox(0, 0.28, tailZ - 0.08, 1.46, 0.16, 0.22, 0.10, 0.11, 0.13, 0, 0.22, 0.1);
    for (const fx of [-0.42, -0.14, 0.14, 0.42]) {
      mb.addBox(fx, 0.27, tailZ - 0.03, 0.03, 0.15, 0.20, 0.16, 0.17, 0.19, 0, 0.3, 0.15);
    }
    // Dual polished chrome exhaust tips
    mb.addCylZ( 0.54, 0.26, tailZ - 0.12, tailZ + 0.07, 0.062, 0.066, 12, 0.85, 0.88, 0.92, chromeMat[0], chromeMat[1]);
    mb.addCylZ(-0.54, 0.26, tailZ - 0.12, tailZ + 0.07, 0.062, 0.066, 12, 0.85, 0.88, 0.92, chromeMat[0], chromeMat[1]);

    return mb.upload(gl);
  }

  // Build Realistic 3D Rally Wheel (18-segment rounded tire + recessed 6-spoke alloy rim + brake rotor & red caliper!)
  function buildWheelMesh(gl, rimRGB = [0.92, 0.80, 0.30]) {
    const mb = new MeshBuilder(false, true);
    const segs = 18;
    const rad = 0.36;
    const rimR = 0.24;
    const hw = 0.145;
    const shW = 0.125;
    const [rr, rg, rb] = rimRGB;

    // 1. Rounded Rubber Tire Profile (revolved smoothly around X-axis)
    const profile = [
      [-hw * 0.92, rimR],
      [-hw,        rimR + 0.06],
      [-shW,       rad - 0.012],
      [0,          rad],
      [ shW,       rad - 0.012],
      [ hw,        rimR + 0.06],
      [ hw * 0.92, rimR]
    ];
    const tireGrid = [];
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const treadTint = (i % 2 === 0) ? 0.11 : 0.14;
      tireGrid.push(profile.map(([px, pr], pi) => {
        const isTread = pi >= 2 && pi <= 4;
        const c = isTread ? [treadTint, treadTint + 0.01, treadTint + 0.02] : [0.14, 0.15, 0.17];
        return { p: [px, ca * pr, sa * pr], c, m: [0.18, 0.04] };
      }));
    }
    mb.addSmoothGrid(tireGrid, [0.13, 0.14, 0.16], [0.18, 0.04], true);

    // 2. Recessed Alloy Barrel, Outer Lip, Hub & 6 Sculpted Rally Spokes (on both faces so L/R wheels look sharp!)
    for (const side of [-1, 1]) {
      const faceX = side * (hw * 0.88);
      const innerX = side * (hw * 0.42);
      // Dark brake recess disc + visible steel brake rotor + red caliper glow
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2;
        const a1 = ((i + 1) / segs) * Math.PI * 2;
        const y0 = Math.cos(a0), z0 = Math.sin(a0);
        const y1 = Math.cos(a1), z1 = Math.sin(a1);
        // Rim lip ring
        const p0 = [faceX, y0 * rimR, z0 * rimR];
        const p1 = [faceX, y1 * rimR, z1 * rimR];
        const p2 = [innerX, y1 * (rimR - 0.03), z1 * (rimR - 0.03)];
        const p3 = [innerX, y0 * (rimR - 0.03), z0 * (rimR - 0.03)];
        if (side > 0) mb.addQuad(...p0, ...p1, ...p2, ...p3, rr, rg, rb, 0.94, 0.88);
        else mb.addQuad(...p1, ...p0, ...p3, ...p2, rr, rg, rb, 0.94, 0.88);

        // Steel brake rotor behind spokes
        const rotR = rimR * 0.78;
        const bCol = (i >= 2 && i <= 5) ? [0.88, 0.14, 0.12] : [0.56, 0.59, 0.64]; // red brake caliper!
        if (side > 0) mb.addTri(innerX * 0.7, 0, 0, innerX * 0.7, y0 * rotR, z0 * rotR, innerX * 0.7, y1 * rotR, z1 * rotR, ...bCol, 0.82, 0.85);
        else mb.addTri(innerX * 0.7, 0, 0, innerX * 0.7, y1 * rotR, z1 * rotR, innerX * 0.7, y0 * rotR, z0 * rotR, ...bCol, 0.82, 0.85);
      }

      // 6 Sculpted Alloy Spokes radiating from center hub
      for (let sp = 0; sp < 6; sp++) {
        const ang = (sp / 6) * Math.PI * 2;
        const c = Math.cos(ang), s = Math.sin(ang);
        const ny = -s * 0.026, nz = c * 0.026;
        const q0 = [faceX * 0.94, c * 0.05 - ny, s * 0.05 - nz];
        const q1 = [faceX * 0.94, c * 0.05 + ny, s * 0.05 + nz];
        const q2 = [faceX * 0.98, c * (rimR - 0.01) + ny * 0.75, s * (rimR - 0.01) + nz * 0.75];
        const q3 = [faceX * 0.98, c * (rimR - 0.01) - ny * 0.75, s * (rimR - 0.01) - nz * 0.75];
        if (side > 0) mb.addQuad(...q0, ...q1, ...q2, ...q3, rr, rg, rb, 0.95, 0.90);
        else mb.addQuad(...q1, ...q0, ...q3, ...q2, rr, rg, rb, 0.95, 0.90);
      }
      // Center hub cap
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
      uniform mat4 uProj;
      uniform mat4 uView;
      uniform mat4 uModel;
      varying vec3 vNorm;
      varying vec3 vCol;
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying float vDist;
      void main() {
        vec4 worldPos = uModel * vec4(aPos, 1.0);
        vec4 viewPos = uView * worldPos;
        gl_Position = uProj * viewPos;
        vNorm = normalize(mat3(uModel) * aNorm);
        vCol = aCol;
        vUv = aUv;
        vWorldPos = worldPos.xyz;
        vDist = length(viewPos.xyz);
      }
    `;
    const mainFS = `
      precision mediump float;
      varying vec3 vNorm;
      varying vec3 vCol;
      varying vec2 vUv;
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
          float gloss = vUv.x;
          float metal = vUv.y;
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
            vec3 ambCol = mix(vec3(0.24, 0.22, 0.20), mix(uSkyHorizon, uSkyTop, 0.45), hemi);
            vec3 diffuse = base * (ambCol * 0.72 + vec3(1.0, 0.97, 0.92) * (0.68 * ndl));

            // Analytical Sky/Horizon/Ground Environment Reflection (automotive clearcoat & glass!)
            vec3 R = reflect(-V, N);
            float rUp = clamp(R.y * 0.5 + 0.5, 0.0, 1.0);
            vec3 envGround = vec3(0.22, 0.20, 0.18);
            vec3 envSky = mix(uSkyHorizon, uSkyTop, clamp(R.y * 1.6, 0.0, 1.0));
            vec3 envCol = mix(envGround, envSky, smoothstep(0.42, 0.58, rUp));

            // Fresnel Schlick clearcoat reflection
            float fresnel = pow(1.0 - ndv, 3.6);
            float reflAmt = clamp((0.08 + 0.65 * fresnel) * gloss * (0.45 + 0.55 * metal), 0.0, 0.82);

            // Crisp Blinn-Phong sun specular (broad metallic sheen + sharp clearcoat glint)
            float specSharp = pow(ndh, mix(14.0, 72.0, gloss)) * gloss * 0.92;
            float specBroad = pow(ndh, 12.0) * metal * 0.22;
            vec3 specCol = mix(vec3(1.0, 0.98, 0.94), base + vec3(0.3), metal * 0.45);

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

    // Prebuild realistic sculpted meshes & custom alloy wheel rims for the 4 hero vehicles + Ghost
    const RIM_COLORS = {
      comet_r4: [0.94, 0.78, 0.24], // Classic WRC Gold
      falke_16: [0.95, 0.96, 0.98], // Rally Tarmac White
      bronco_gt: [0.34, 0.37, 0.42], // Gunmetal Deep-Dish
      lynx_evo: [0.80, 0.84, 0.88]  // Brushed Titanium
    };
    const carMeshes = {};
    const carMeshesLOD = {};
    const wheelMeshes = {};
    for (const v of window.GRAVEL_DATA.VEHICLES) {
      carMeshes[v.id] = buildCarBodyMesh(gl, v.bodyColor, v.accentColor, false, v.id);
      carMeshesLOD[v.id] = buildCarBodyMesh(gl, v.bodyColor, v.accentColor, true, v.id);
      wheelMeshes[v.id] = buildWheelMesh(gl, RIM_COLORS[v.id] || [0.86, 0.86, 0.88]);
    }
    const ghostMesh = buildCarBodyMesh(gl, [0.22, 0.90, 1.0], [0.90, 1.0, 1.0], false, 'comet_r4');
    const defaultWheelMesh = wheelMeshes.comet_r4;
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

    function drawMesh(mesh, mMat, alpha = 1.0, tint = [1, 1, 1], carMode = false) {
      gl.uniformMatrix4fv(locMain.uModel, false, mMat);
      gl.uniform1f(locMain.uUseTex, mesh.textured ? 1.0 : 0.0);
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

      if ((mesh.textured || mesh.hasMat) && mesh.uvBuf) {
        gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuf);
        gl.enableVertexAttribArray(locMain.aUv);
        gl.vertexAttribPointer(locMain.aUv, 2, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(locMain.aUv);
        gl.vertexAttrib2f(locMain.aUv, 0.5, 0.2);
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

      // Main sculpted metallic car body with suspension heave, pitch, roll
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
      const tint = car.damageFlash > 0 ? [1.25, 0.85, 0.85] : [1, 1, 1];
      drawMesh(bodyMesh, modelM, isGhost ? 0.42 : 1.0, tint, !isGhost);

      // 4 Realistic Multi-Spoke Wheels with Brake Calipers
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
          drawMesh(wMesh, modelM, 1.0, [1, 1, 1], true);
        }

        // Bright glowing dual brake light clusters when braking
        if (car.braking) {
          const tailDist = car.vehicleId === 'falke_16' ? 1.88 : (car.vehicleId === 'bronco_gt' ? 2.16 : 2.10);
          for (const side of [-0.58, 0.58]) {
            const rx = car.x + side * cy - tailDist * sy;
            const rz = car.z + side * sy + tailDist * cy;
            M4.fromTRS(modelM, rx, car.y + 0.72 + (car.suspHeave || 0), rz, car.yaw, Math.PI * 0.5, 0, 0.48, 1.0, 0.17);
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
