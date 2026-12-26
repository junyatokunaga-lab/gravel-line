// GRAVEL LINE - 120Hz 4-Wheel Rally Physics, AI Drivers, 30Hz Ghost & Co-Driver
// Spec Sections 5, 6, 8, 11, 12

window.GRAVEL_PHYSICS = (() => {
  const RAD2DEG = 180 / Math.PI;

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  // Gear speed bands (normalized fraction of car maxSpeed)
  const GEAR_MAX_FRAC = [0, 0.25, 0.42, 0.60, 0.77, 0.91, 1.04];

  function createCarState(opts) {
    const vehicle = window.GRAVEL_DATA.VEHICLES.find(v => v.id === opts.vehicleId) || window.GRAVEL_DATA.VEHICLES[0];
    const tire = window.GRAVEL_DATA.TIRES[opts.tireId || 'gravel'] || window.GRAVEL_DATA.TIRES.gravel;
    const susp = window.GRAVEL_DATA.SUSPENSIONS[opts.suspId || 'medium'] || window.GRAVEL_DATA.SUSPENSIONS.medium;
    const gearCfg = window.GRAVEL_DATA.GEAR_RATIOS[opts.gearId || 'standard'] || window.GRAVEL_DATA.GEAR_RATIOS.standard;

    const sp = opts.track.sampleAt(opts.startS || 12);
    const lat = opts.startLat || 0;

    return {
      id: opts.id || 'p1',
      name: opts.name || vehicle.name,
      isPlayer: !!opts.isPlayer,
      isAI: !!opts.isAI,
      vehicleId: vehicle.id,
      vehicle,
      tire,
      susp,
      gearCfg,
      transmission: opts.transmission || 'AT', // 'AT' | 'MT'

      // World transform
      x: sp.x + sp.rx * lat,
      y: sp.y,
      z: sp.z + sp.rz * lat,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: sp.heading,
      yawRate: 0,
      pitch: sp.pitch,
      roll: sp.bank,

      // Ground & 4-wheel suspension telemetry
      s: opts.startS || 12,
      lateral: lat,
      surface: sp.surface,
      groundY: sp.y,
      groundPitch: sp.pitch,
      groundBank: sp.bank,
      grounded: true,
      groundedWheels: 4,
      airTime: 0,
      suspHeave: 0,
      suspVel: 0,
      suspPitch: 0,
      suspRoll: 0,
      wheelDrop: [0, 0, 0, 0],
      wheelSpin: 0,
      steerVisual: 0,

      // Driving telemetry
      speed: 0, // m/s
      speedKmh: 0,
      vFwd: 0,
      vLat: 0,
      slipAngleDeg: 0,
      isDrifting: false,
      isStalling: false,
      gear: 1, // -1 = R, 1..6
      rpm: 1600,
      throttle: 0,
      brake: 0,
      braking: false,
      handbrake: false,
      steerInput: 0,
      prevSteer: 0,
      flickCharge: 0,
      flickDir: 0,

      // Collision, damage & auto-recovery
      wrongWayTimer: 0,
      stuckTimer: 0,
      wrongWay: false,
      damageFlash: 0,
      visualDamage: 0,
      lastHitIntensity: 0,
      lastLandIntensity: 0,
      lastSkidPos: null,

      // Camera smooth follow state (Spec Section 9: 0.15s lag)
      camMode: 0, // 0: Chase, 1: Hood, 2: Cockpit
      camYaw: sp.heading,
      camX: sp.x - sp.fx * 6.5,
      camY: sp.y + 2.6,
      camZ: sp.z - sp.fz * 6.5,
      camFov: 60,
      camShake: 0,

      // AI-specific parameters
      aiSkill: opts.aiSkill || 0.94,
      aiLaneOffset: lat,
      aiTargetLane: lat,
      aiLaneTimer: 1.5,

      // Race progression
      finished: false,
      finishTime: 0,
      nextCheckpointIdx: 0,
      sectorTimes: []
    };
  }

  function stepCarPhysics(car, input, track, dt, settings, events) {
    const P = window.GRAVEL_DATA.PHYSICS;
    const surf = window.GRAVEL_DATA.SURFACES[car.surface] || window.GRAVEL_DATA.SURFACES.gravel;
    const veh = car.vehicle;

    // Smooth steering input
    const rawSteer = clamp(input.steer || 0, -1, 1);
    const steerSmooth = Math.min(1, dt * 13.5);
    car.prevSteer = car.steerInput;
    car.steerInput = lerp(car.steerInput, rawSteer, steerSmooth);
    car.steerVisual = car.steerInput;

    let throttle = clamp(input.throttle || 0, 0, 1);
    let brake = clamp(input.brake || 0, 0, 1);
    const driftKick = !!input.driftKick;
    const driftHold = !!input.driftHold;

    // Accessibility: Auto-Brake Assist (Spec Section 11)
    if (car.isPlayer && settings.autoBrake && car.grounded) {
      const lookAhead = track.sampleAt(car.s + clamp(car.speed * 1.4, 22, 85));
      if (car.speed > lookAhead.targetSpeed * 1.04) {
        const excess = clamp((car.speed - lookAhead.targetSpeed) / 14, 0, 0.85);
        brake = Math.max(brake, excess);
        throttle *= (1 - excess * 0.8);
      }
    }

    car.throttle = throttle;
    car.brake = brake;
    car.handbrake = driftKick || driftHold;
    car.braking = brake > 0.15 || driftKick;

    // Scandinavian Flick detector (Spec Section 5: 逆に振ってから切る)
    const steerDelta = car.steerInput - car.prevSteer;
    if (Math.abs(car.steerInput) > 0.45 && car.speed > 13) {
      if (Math.sign(car.steerInput) !== car.flickDir && Math.abs(steerDelta) > 0.015) {
        if (car.flickCharge > 0.18) {
          // Trigger flick yaw boost into the new turn!
          car.yawRate += Math.sign(car.steerInput) * 1.15 * veh.driftBias;
          car.flickCharge = 0;
        }
      }
      car.flickDir = Math.sign(car.steerInput);
      car.flickCharge = Math.min(0.6, car.flickCharge + dt * 1.6);
    } else {
      car.flickCharge = Math.max(0, car.flickCharge - dt * 1.8);
    }

    // Forward & Right unit vectors in XZ plane
    const fx = Math.sin(car.yaw);
    const fz = -Math.cos(car.yaw);
    const rx = Math.cos(car.yaw);
    const rz = Math.sin(car.yaw);

    // Local velocity decomposition
    let vFwd = car.vx * fx + car.vz * fz;
    let vLat = car.vx * rx + car.vz * rz;
    const speed = Math.hypot(vFwd, vLat);

    // Project onto track & sample 4-wheel heights (4-wheel raycast approximation)
    const proj = track.project(car.x, car.z, car.s);
    car.s = proj.s;
    car.lateral = proj.lateral;
    const sp = proj.sample;
    car.surface = sp.surface;
    car.groundPitch = sp.pitch;
    car.groundBank = sp.bank;

    // 4-wheel raycast terrain heights accounting for track bank & pitch
    const bankSin = Math.sin(sp.bank);
    const pitchSin = Math.sin(sp.pitch);
    const baseGroundY = sp.y + proj.lateral * bankSin;
    car.groundY = baseGroundY;

    // Sample 4 corners slightly around car center
    const wheelOffsets = [[-0.9, -1.3], [0.9, -1.3], [-0.9, 1.3], [0.9, 1.3]];
    let wheelsTouching = 0;
    for (let w = 0; w < 4; w++) {
      const [wxL, wzL] = wheelOffsets[w];
      const wGround = baseGroundY + wxL * bankSin - wzL * pitchSin;
      const clearance = car.y - wGround;
      if (clearance <= 0.24) {
        wheelsTouching++;
        car.wheelDrop[w] = clamp(-clearance * 0.4, -0.14, 0.14);
      } else {
        car.wheelDrop[w] = lerp(car.wheelDrop[w], -0.18, dt * 10);
      }
    }
    car.groundedWheels = wheelsTouching;

    // Vertical physics (jumps & suspension landing)
    if (car.y > baseGroundY + 0.08 || car.vy > 0.35) {
      car.grounded = false;
      car.airTime += dt;
      car.vy -= P.gravity * dt;
      car.y += car.vy * dt;
      if (car.y <= baseGroundY) {
        const impactVy = Math.abs(car.vy);
        car.y = baseGroundY;
        car.vy = 0;
        car.grounded = true;
        if (car.airTime > 0.28 && impactVy > 3.5) {
          // Suspension landing absorption (soft susp absorbs better!)
          const absorb = car.susp.id === 'soft' ? 0.72 : (car.susp.id === 'hard' ? 1.18 : 1.0);
          car.suspVel = -clamp(impactVy * 0.22 * absorb, 0.4, 2.6);
          car.lastLandIntensity = clamp(impactVy / 14, 0.2, 1.0);
          car.camShake = Math.max(car.camShake, car.lastLandIntensity * 0.38);
          if (events && car.isPlayer) events.push({ type: 'land', intensity: car.lastLandIntensity });
        }
        car.airTime = 0;
      }
    } else {
      // Follow road surface smoothly; launch naturally off sudden negative slope crests!
      const expectedVy = vFwd * Math.tan(sp.pitch);
      const prevGroundVy = (baseGroundY - car.y) / dt;
      if (car.grounded && vFwd > 22 && expectedVy > 1.8 && prevGroundVy < expectedVy - 3.0) {
        // Crest launch!
        car.vy = expectedVy * 0.92;
        car.grounded = false;
      } else {
        car.y = baseGroundY;
        car.vy = expectedVy;
        car.grounded = true;
        car.airTime = 0;
      }
    }

    // Spring-damper body heave (visual 4-wheel suspension feel)
    const springK = 52 * car.susp.stiffness;
    const damperC = 9.5;
    const suspAcc = -springK * car.suspHeave - damperC * car.suspVel;
    car.suspVel += suspAcc * dt;
    car.suspHeave = clamp(car.suspHeave + car.suspVel * dt, -0.22, 0.16);

    // Slip angle calculation
    const slipRad = Math.atan2(vLat, Math.max(3.0, Math.abs(vFwd)));
    const slipAngleDeg = Math.abs(slipRad) * RAD2DEG;
    car.slipAngleDeg = slipAngleDeg;
    car.isDrifting = car.grounded && speed > 9.5 && slipAngleDeg > P.driftThresholdDeg;
    car.isStalling = car.grounded && speed > 8.0 && slipAngleDeg > P.stallThresholdDeg;

    // Effective surface + tire + suspension + vehicle grip
    const isOffroad = (car.surface === 'gravel' || car.surface === 'mud' || car.surface === 'snow' || car.surface === 'ice');
    const tireMult = car.tire.mult[car.surface] || 1.0;
    const suspGripMult = isOffroad ? car.susp.offroadBonus : car.susp.tarmacTurnBonus;
    const vehAffinity = isOffroad ? veh.offroadAffinity : veh.tarmacAffinity;

    // Mud rut stability bonus (Spec Section 5: 轍に沿うと安定する)
    let mudRutBonus = 1.0;
    if (surf.rutStability > 0) {
      const rutDistL = Math.abs(car.lateral + sp.halfWidth * 0.42);
      const rutDistR = Math.abs(car.lateral - sp.halfWidth * 0.42);
      const inRut = Math.min(rutDistL, rutDistR) < 1.35;
      if (inRut && slipAngleDeg < 18) {
        mudRutBonus = 1.0 + surf.rutStability;
      }
    }

    // Slight grip penalty when off the paved road onto the shoulder
    const offRoadMargin = Math.abs(car.lateral) > sp.halfWidth ? 0.78 : 1.0;
    const effGrip = surf.grip * tireMult * suspGripMult * vehAffinity * mudRutBonus * offRoadMargin;
    const effAccel = surf.accel * (0.65 + 0.35 * tireMult) * veh.enginePower * car.gearCfg.accelMult;
    const maxSpeedMs = (veh.maxSpeedKmh / 3.6) * car.gearCfg.topSpeedMult;

    // Transmission & RPM logic
    if (car.transmission === 'AT') {
      if (brake > 0.5 && vFwd <= 0.8 && throttle < 0.1) {
        car.gear = -1; // Reverse
      } else if (car.gear === -1 && throttle > 0.1) {
        car.gear = 1;
      } else if (car.gear >= 1) {
        const speedFrac = Math.max(0, vFwd) / maxSpeedMs;
        while (car.gear < 6 && speedFrac > GEAR_MAX_FRAC[car.gear] * 0.94) car.gear++;
        while (car.gear > 1 && speedFrac < GEAR_MAX_FRAC[car.gear - 1] * 0.82) car.gear--;
      }
    } else {
      // MT mode: handle shift impulses from input
      if (input.shiftUpPressed && car.gear < 6) {
        car.gear = car.gear === -1 ? 1 : car.gear + 1;
      }
      if (input.shiftDownPressed && car.gear > -1) {
        car.gear = car.gear === 1 ? -1 : car.gear - 1;
      }
    }

    // Compute RPM from wheel speed & gear
    let targetRpm = 1450;
    let gearPowerFactor = 1.0;
    if (car.gear === -1) {
      targetRpm = 1800 + Math.min(1, Math.abs(vFwd) / 14) * 5200;
    } else {
      const gLo = GEAR_MAX_FRAC[car.gear - 1] * 0.72;
      const gHi = GEAR_MAX_FRAC[car.gear];
      const frac = Math.max(0, vFwd) / maxSpeedMs;
      const inBand = clamp((frac - gLo) / Math.max(0.12, gHi - gLo), 0, 1.08);
      targetRpm = 1600 + inBand * 6200 + throttle * (car.isDrifting ? 650 : 280);
      // MT penalty if bogging in too high a gear or hitting rev limiter
      if (inBand > 1.02) gearPowerFactor = 0.25;
      else if (car.gear >= 3 && frac < GEAR_MAX_FRAC[car.gear - 2] * 0.75) gearPowerFactor = 0.68;
      else gearPowerFactor = 1.06; // subtle reward for optimal gear!
    }
    car.rpm = lerp(car.rpm, clamp(targetRpm, 1200, 8200), Math.min(1, dt * 16));

    // Longitudinal & Lateral Forces (when grounded)
    if (car.grounded) {
      const slopeGravity = -P.gravity * Math.sin(sp.pitch) * 0.42; // tangible hill climb & volcanic downhill speed!
      let fwdAcc = slopeGravity;

      if (car.gear === -1) {
        const revInput = car.transmission === 'AT' ? brake : throttle;
        if (revInput > 0.05 && vFwd > -14) {
          fwdAcc -= 11.5 * revInput;
        }
        if (car.transmission === 'MT' && brake > 0.05) {
          fwdAcc += Math.sign(-vFwd) * 18 * brake;
        }
      } else {
        if (throttle > 0.02) {
          // Strong punchy arcade acceleration curve tapering near maxSpeed
          const speedRatio = clamp(vFwd / maxSpeedMs, 0, 1.15);
          const torqueCurve = Math.max(0.06, 1.25 - speedRatio * 1.05);
          // 4WD accelerates stronger on loose surfaces than 2WD
          const driveTraction = veh.drive === '4WD' ? 1.08 : (isOffroad ? 0.92 : 1.02);
          fwdAcc += 19.8 * effAccel * torqueCurve * gearPowerFactor * driveTraction * throttle;
        }
        if (brake > 0.02) {
          if (vFwd > 0.5) {
            const brakePower = (16.5 + surf.grip * 14.0) * surf.brakeBonus * (0.75 + 0.25 * tireMult);
            fwdAcc -= brakePower * brake;
          } else if (car.transmission === 'AT') {
            car.gear = -1;
          }
        }
      }

      if (driftKick && Math.abs(vFwd) > 1.0) {
        // Brief weight-transfer scrub on double-tap kick without killing corner exit speed
        fwdAcc -= Math.sign(vFwd) * (2.6 + surf.grip * 1.8);
      }

      // Rolling resistance + aerodynamic drag
      const aeroDrag = 0.00048 * vFwd * Math.abs(vFwd);
      const rollDrag = surf.rollingDrag * 16.0 * Math.sign(vFwd) * Math.min(1, Math.abs(vFwd) * 0.5);
      fwdAcc -= (aeroDrag + rollDrag);

      // Drift drag: mild & fun in 12°-40°, strong stall drag > 45° (Spec Section 5)
      if (car.isStalling) {
        const overDeg = slipAngleDeg - P.stallThresholdDeg;
        fwdAcc -= Math.sign(vFwd) * (5.5 + overDeg * 0.36);
      } else if (car.isDrifting) {
        fwdAcc -= Math.sign(vFwd) * (1.2 + (slipAngleDeg - 12) * 0.06);
      }

      vFwd += fwdAcc * dt;
      // Soft top speed cap (downhill allows a slight +8% overspeed thrill)
      if (vFwd > maxSpeedMs * 1.08) vFwd = lerp(vFwd, maxSpeedMs * 1.08, dt * 3);

      // --- Steering & Arcade Drift Yaw Model ---
      const speedFactor = clamp(speed / 12.0, 0, 1.0);
      const highSpeedDamp = 1.0 / (1.0 + speed * 0.015);
      const baseTurn = 2.65 * veh.turnRate * (0.58 + 0.42 * effGrip) * highSpeedDamp;

      // Drift triggers: L/R double-tap kick & hold, brake-turn weight transfer, FR throttle oversteer
      let driftMult = 1.0;
      let lateralGripFactor = 1.0;
      if (driftKick && speed > 8) {
        driftMult = 1.68 * veh.driftBias;
        lateralGripFactor = 0.33;
      } else if (driftHold && speed > 8) {
        // Sustain crisp 20-35° rally power-slide without unintended spin-out
        const overGuard = slipAngleDeg > 32 ? clamp((slipAngleDeg - 32) / 14, 0, 1) : 0;
        driftMult = lerp(1.28 * veh.driftBias, 0.88, overGuard);
        lateralGripFactor = lerp(0.47, 0.82, overGuard);
      } else if (brake > 0.18 && Math.abs(car.steerInput) > 0.2 && speed > 12) {
        // Light brake + steer initiates drift cleanly
        driftMult = 1.32 * veh.driftBias;
        lateralGripFactor = 0.62;
      } else if (veh.drive === 'FR' && throttle > 0.7 && Math.abs(car.steerInput) > 0.35 && speed > 14) {
        driftMult = 1.24;
        lateralGripFactor = 0.72;
      } else if (car.isDrifting) {
        // Sustain drift gracefully while throttle + steer held
        driftMult = 1.12;
        lateralGripFactor = 0.66;
      }

      // Direction sign (reversing flips steering)
      const dirSign = vFwd >= -0.2 ? 1 : -1;
      let desiredYawRate = car.steerInput * baseTurn * driftMult * speedFactor * dirSign;

      // Accessibility: Steering Assist & Counter-Steer Assist (Spec Sections 5 & 11)
      if (car.isPlayer) {
        const steerAssist = settings.steerAssist || 'low'; // 'off' | 'low' | 'high'
        const counterStrength = steerAssist === 'high' ? 2.4 : (steerAssist === 'low' ? 1.35 : 0.45);

        // Counter-steer stabilization when drifting (velocity angle = yaw + slipRad)
        if (car.isDrifting) {
          const driftStabilize = slipRad * counterStrength * veh.stabilityFactor * 0.55;
          desiredYawRate += driftStabilize;
        }
        // Subtle road-following guidance when high steering assist enabled
        if (steerAssist === 'high' && speed > 10) {
          const headingErr = wrapAngle(sp.heading - car.yaw);
          const latCorr = clamp(-car.lateral / sp.halfWidth, -1, 1) * 0.35;
          desiredYawRate += clamp(headingErr + latCorr, -0.65, 0.65) * 1.1;
        }
      }

      // Yaw response inertia (dry asphalt snaps faster, snow/ice floats wider)
      const yawResponse = (4.8 + effGrip * 5.2) * surf.slideSnap;
      car.yawRate = lerp(car.yawRate, desiredYawRate, Math.min(1, dt * yawResponse));
      car.yaw = wrapAngle(car.yaw + car.yawRate * dt);

      // Lateral tire friction (lowers during drift so car slides sideways naturally!)
      const latGrip = (2.8 + effGrip * 8.4) * lateralGripFactor * (0.75 + 0.25 * veh.stabilityFactor);
      // Forward momentum transfers partly into lateral velocity when yawing
      vLat -= car.yawRate * vFwd * dt * 0.92;
      // Lateral tire bite dampens sideways velocity
      const latDamp = Math.exp(-latGrip * dt);
      vLat *= latDamp;

      // FF cars pull nose straighter under throttle out of drifts
      if (veh.drive === 'FF' && throttle > 0.5 && car.isDrifting) {
        vLat *= Math.exp(-1.8 * dt);
      }
      // 4WD rally pull-out thrust during mid-drift!
      if (veh.drive === '4WD' && throttle > 0.6 && car.isDrifting && !car.isStalling) {
        vFwd += 2.2 * effAccel * dt;
      }

      // Recompute world velocity from updated car heading
      const nfx = Math.sin(car.yaw), nfz = -Math.cos(car.yaw);
      const nrx = Math.cos(car.yaw), nrz = Math.sin(car.yaw);
      car.vx = vFwd * nfx + vLat * nrx;
      car.vz = vFwd * nfz + vLat * nrz;

      // Body suspension pitch & roll from acceleration and cornering G
      const targetPitch = clamp(-fwdAcc * 0.0042 * car.susp.rollFactor, -0.07, 0.08);
      const latG = car.yawRate * vFwd;
      const targetRoll = clamp(latG * 0.0052 * car.susp.rollFactor, -0.14, 0.14);
      car.suspPitch = lerp(car.suspPitch, targetPitch, Math.min(1, dt * 10));
      car.suspRoll = lerp(car.suspRoll, targetRoll, Math.min(1, dt * 10));
      car.pitch = lerp(car.pitch, sp.pitch, Math.min(1, dt * 12));
      car.roll = lerp(car.roll, sp.bank, Math.min(1, dt * 10));
    } else {
      // Airborne: gently pitch nose slightly down for dramatic jump arc
      car.pitch = lerp(car.pitch, clamp(car.vy * 0.025, -0.22, 0.24), dt * 3.5);
      car.roll = lerp(car.roll, 0, dt * 2.0);
      car.yaw = wrapAngle(car.yaw + car.yawRate * 0.25 * dt);
    }

    // Integrate world XZ position
    car.x += car.vx * dt;
    car.z += car.vz * dt;
    car.wheelSpin += vFwd * dt * 2.8;

    // --- Track Boundary Wall Collision (Guaranteed No Out-of-Bounds Clipping!) ---
    const postProj = track.project(car.x, car.z, car.s);
    car.s = postProj.s;
    car.lateral = postProj.lateral;
    const psp = postProj.sample;
    const wallLimit = psp.halfWidth + 2.05;

    if (Math.abs(car.lateral) > wallLimit) {
      const side = Math.sign(car.lateral); // +1 right wall, -1 left wall
      // Push car strictly inside barrier
      const clampedLat = side * wallLimit;
      car.x = psp.x + psp.rx * clampedLat;
      car.z = psp.z + psp.rz * clampedLat;
      car.lateral = clampedLat;

      // Outward wall normal in XZ: (side * psp.rx, side * psp.rz)
      const wnx = side * psp.rx;
      const wnz = side * psp.rz;
      const vn = car.vx * wnx + car.vz * wnz; // velocity into wall (>0 means hitting wall)

      if (vn > 0.5) {
        const curSpd = Math.hypot(car.vx, car.vz) || 1;
        const impactSin = clamp(vn / curSpd, 0, 1);
        const impactDeg = Math.asin(impactSin) * RAD2DEG;

        // Spec Section 5:
        // Shallow wall graze: lose 10-20% speed
        // Head-on impact: lose 60% speed
        let speedRetention;
        if (impactDeg < 35) {
          const t = impactDeg / 35;
          const loss = lerp(P.wallGrazeLossMin, P.wallGrazeLossMax, t);
          speedRetention = 1.0 - loss;
        } else {
          speedRetention = 1.0 - P.headOnLoss;
        }

        // Deflect velocity along track tangent + slight bounce inward
        const vt = car.vx * psp.fx + car.vz * psp.fz;
        const newSpeed = curSpd * speedRetention;
        const signT = vt >= 0 ? 1 : -1;
        car.vx = psp.fx * signT * newSpeed - wnx * Math.min(4.5, vn * 0.35);
        car.vz = psp.fz * signT * newSpeed - wnz * Math.min(4.5, vn * 0.35);

        // Gently guide yaw back along barrier so you don't get snagged!
        const diffH = wrapAngle(psp.heading - car.yaw);
        if (Math.abs(diffH) < 1.35) {
          car.yaw = wrapAngle(car.yaw + diffH * 0.32);
        }
        car.yawRate *= 0.3;

        const intensity = clamp(vn / 22, 0.15, 1.0);
        car.lastHitIntensity = intensity;
        car.damageFlash = 0.22;
        car.visualDamage = Math.min(1.0, car.visualDamage + intensity * 0.25);
        car.camShake = Math.max(car.camShake, intensity * (impactDeg >= 35 ? 0.65 : 0.25));
        if (events && car.isPlayer) events.push({ type: 'wall', intensity, headOn: impactDeg >= 35 });
      }
    }

    // Update final speed readouts
    car.vFwd = car.vx * Math.sin(car.yaw) - car.vz * Math.cos(car.yaw);
    car.vLat = car.vx * Math.cos(car.yaw) + car.vz * Math.sin(car.yaw);
    car.speed = Math.hypot(car.vx, car.vz);
    car.speedKmh = Math.round(car.speed * 3.6);
    if (car.damageFlash > 0) car.damageFlash = Math.max(0, car.damageFlash - dt);
    if (car.camShake > 0) car.camShake = Math.max(0, car.camShake - dt * 1.6);

    // Wrong-way & Stuck Auto-Recovery (Spec Section 5: 3秒続いたら直近の道路上に復帰)
    const headingDot = Math.sin(car.yaw) * psp.fx - Math.cos(car.yaw) * psp.fz;
    car.wrongWay = headingDot < -0.35 && car.speed > 2.0;
    if (car.wrongWay) {
      car.wrongWayTimer += dt;
    } else {
      car.wrongWayTimer = Math.max(0, car.wrongWayTimer - dt * 2.5);
    }

    if (!car.finished && (throttle > 0.5 || brake > 0.5) && car.speed < 1.2 && Math.abs(car.lateral) > psp.halfWidth + 0.5) {
      car.stuckTimer += dt;
    } else {
      car.stuckTimer = 0;
    }

    if (car.wrongWayTimer >= P.resetWaitSeconds || car.stuckTimer >= P.resetWaitSeconds) {
      resetCarToTrack(car, track);
      if (events && car.isPlayer) events.push({ type: 'reset' });
    }
  }

  function resetCarToTrack(car, track) {
    const sp = track.sampleAt(car.s);
    car.x = sp.x;
    car.y = sp.y + 0.15;
    car.z = sp.z;
    car.vx = sp.fx * 6.0;
    car.vy = 0;
    car.vz = sp.fz * 6.0;
    car.yaw = sp.heading;
    car.yawRate = 0;
    car.pitch = sp.pitch;
    car.roll = sp.bank;
    car.lateral = 0;
    car.wrongWayTimer = 0;
    car.stuckTimer = 0;
    car.wrongWay = false;
    car.gear = 1;
  }

  // Update Camera Position/FOV (Spec Section 9: 0.15s chase lag, 60-75 deg dynamic FOV, 3 modes)
  function updateCamera(car, dt, settings) {
    const P = window.GRAVEL_DATA.PHYSICS;
    const speedFrac = clamp(car.speed / 56.0, 0, 1);
    const targetFov = lerp(P.fovMin, P.fovMax, speedFrac);
    car.camFov = lerp(car.camFov, targetFov, Math.min(1, dt * 6));

    // Smooth yaw lag (~0.15s time constant)
    const lagAlpha = 1.0 - Math.exp(-dt / Math.max(0.03, P.chaseCamLag));
    const yawDiff = wrapAngle(car.yaw - car.camYaw);
    car.camYaw = wrapAngle(car.camYaw + yawDiff * lagAlpha);

    const shakeAmp = (settings.cameraShake !== false) ? car.camShake * 0.24 : 0;
    const shX = (Math.random() - 0.5) * shakeAmp;
    const shY = (Math.random() - 0.5) * shakeAmp;

    const fx = Math.sin(car.yaw), fz = -Math.cos(car.yaw);

    if (car.camMode === 0) {
      // 後方追従 (Chase Cam)
      const cfx = Math.sin(car.camYaw), cfz = -Math.cos(car.camYaw);
      const dist = 6.2 + speedFrac * 0.9;
      const height = 2.45 + speedFrac * 0.18;
      const desiredX = car.x - cfx * dist;
      const desiredY = car.y + height - Math.sin(car.pitch) * 1.4;
      const desiredZ = car.z - cfz * dist;
      const posAlpha = 1.0 - Math.exp(-dt * 14);
      car.camX = lerp(car.camX, desiredX, posAlpha);
      car.camY = lerp(car.camY, desiredY, posAlpha);
      car.camZ = lerp(car.camZ, desiredZ, posAlpha);
      return {
        camPos: [car.camX + shX, car.camY + shY, car.camZ],
        camTarget: [car.x + fx * 10.0, car.y + 1.15 + Math.sin(car.pitch) * 4.0, car.z + fz * 10.0],
        fovDeg: car.camFov,
        hidePlayerBody: false
      };
    } else if (car.camMode === 1) {
      // ボンネット (Hood Cam) — mounted ahead of windshield overlooking painted rally hood
      const cx = car.x + fx * 0.78 + shX * 0.35;
      const cy = car.y + 1.32 + car.suspHeave + shY * 0.35;
      const cz = car.z + fz * 0.78;
      return {
        camPos: [cx, cy, cz],
        camTarget: [cx + fx * 28, cy + Math.sin(car.pitch + car.suspPitch) * 28 - 1.35, cz + fz * 28],
        fovDeg: car.camFov + 3,
        hidePlayerBody: false
      };
    } else {
      // 車内 (Cockpit Cam)
      const cx = car.x + fx * 0.05 + shX * 0.3;
      const cy = car.y + 1.24 + car.suspHeave + shY * 0.3;
      const cz = car.z + fz * 0.05;
      return {
        camPos: [cx, cy, cz],
        camTarget: [cx + fx * 30, cy + Math.sin(car.pitch + car.suspPitch) * 30 - 0.6, cz + fz * 30],
        fovDeg: car.camFov + 5,
        hidePlayerBody: true
      };
    }
  }

  // AI Driver Controller (Spec Section 8: racing line, target speed * difficulty, +-5% rubberband, obstacle avoidance)
  function computeAIInput(ai, track, allCars, leaderPlayerS, diffMult, dt) {
    const lookDist = clamp(ai.speed * 0.95, 16, 46);
    const spNow = track.sampleAt(ai.s);
    const spLook = track.sampleAt(ai.s + lookDist);
    const spFar = track.sampleAt(ai.s + lookDist * 1.9);

    // Obstacle avoidance: check if any car is directly ahead within 24m
    ai.aiLaneTimer -= dt;
    let blockedSide = 0;
    for (const other of allCars) {
      if (other === ai) continue;
      const ds = other.s - ai.s;
      if (ds > 2 && ds < 24 && Math.abs(other.lateral - ai.lateral) < 2.6) {
        blockedSide = other.lateral >= ai.lateral ? 1 : -1;
        break;
      }
    }
    if (blockedSide !== 0) {
      const safeLat = clamp(ai.lateral - blockedSide * 3.4, -spNow.halfWidth + 1.6, spNow.halfWidth - 1.6);
      ai.aiTargetLane = safeLat;
      ai.aiLaneTimer = 1.2;
    } else if (ai.aiLaneTimer <= 0) {
      // Apex-seeking racing line!
      const apex = clamp(-Math.sign(spLook.k) * spLook.halfWidth * 0.38, -spNow.halfWidth + 2.0, spNow.halfWidth - 2.0);
      ai.aiTargetLane = apex;
      ai.aiLaneTimer = 0.8;
    }
    ai.aiLaneOffset = lerp(ai.aiLaneOffset, ai.aiTargetLane, dt * 2.2);

    // Steering toward target point on track
    const tx = spLook.x + spLook.rx * ai.aiLaneOffset;
    const tz = spLook.z + spLook.rz * ai.aiLaneOffset;
    const desiredHeading = Math.atan2(tx - ai.x, -(tz - ai.z));
    const hErr = wrapAngle(desiredHeading - ai.yaw);
    const steer = clamp(hErr * 2.4, -1, 1);

    // Rubber-banding strictly clamped to +-5% (Spec Section 8)
    let rubberBand = 1.0;
    if (leaderPlayerS !== null) {
      const gap = ai.s - leaderPlayerS; // + means AI is ahead of player
      if (gap > 220) rubberBand = 0.95;
      else if (gap < -120) rubberBand = 1.05;
      else rubberBand = clamp(1.0 - gap * 0.00022, 0.95, 1.05);
    }

    const rawTargetV = Math.min(spNow.targetSpeed, spLook.targetSpeed, spFar.targetSpeed * 1.08);
    const targetV = rawTargetV * diffMult * ai.aiSkill * rubberBand;

    let throttle = 0;
    let brake = 0;
    if (ai.speed < targetV - 0.8) {
      throttle = clamp((targetV - ai.speed) / 4.5, 0.35, 1.0);
    } else if (ai.speed > targetV + 2.2) {
      brake = clamp((ai.speed - targetV) / 8.0, 0.15, 0.95);
    } else {
      throttle = 0.45;
    }
    if (ai.finished) { throttle = 0; brake = 0.6; }

    return { steer, throttle, brake, handbrake: false };
  }

  // Soft Arcade Car-to-Car Collision Resolution
  function resolveCarCollisions(cars) {
    const minDist = 2.35;
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i], b = cars[j];
        if (Math.abs(a.s - b.s) > 8) continue;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.01 && d < minDist) {
          const nx = dx / d, nz = dz / d;
          const overlap = (minDist - d) * 0.5;
          a.x -= nx * overlap; a.z -= nz * overlap;
          b.x += nx * overlap; b.z += nz * overlap;
          const rvx = b.vx - a.vx, rvz = b.vz - a.vz;
          const vn = rvx * nx + rvz * nz;
          if (vn < 0) {
            const imp = -vn * 0.55;
            a.vx -= nx * imp; a.vz -= nz * imp;
            b.vx += nx * imp; b.vz += nz * imp;
            if (a.isPlayer) a.camShake = Math.max(a.camShake, 0.18);
            if (b.isPlayer) b.camShake = Math.max(b.camShake, 0.18);
          }
        }
      }
    }
  }

  // 30Hz Ghost Recorder & Interpolated Player (Spec Section 12)
  function createGhostSystem(stageId) {
    const storageKey = `gravel_line_ghost_${stageId}`;
    let bestData = null;
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) bestData = JSON.parse(raw);
    } catch (_) {}

    let recording = [];
    let recTimer = 0;
    const sampleDt = 1 / window.GRAVEL_DATA.PHYSICS.ghostSampleHz;

    function resetRecording() {
      recording = [];
      recTimer = 0;
    }

    function record(car, elapsed, dt) {
      recTimer += dt;
      if (recTimer >= sampleDt || recording.length === 0) {
        recTimer -= sampleDt;
        recording.push([
          Math.round(elapsed * 1000) / 1000,
          Math.round(car.x * 100) / 100,
          Math.round(car.y * 100) / 100,
          Math.round(car.z * 100) / 100,
          Math.round(car.yaw * 1000) / 1000,
          Math.round(car.pitch * 1000) / 1000
        ]);
      }
    }

    function saveIfBest(totalTime, vehicleId) {
      if (!bestData || totalTime < bestData.time) {
        bestData = { time: totalTime, vehicleId, frames: recording };
        try {
          localStorage.setItem(storageKey, JSON.stringify(bestData));
        } catch (_) {}
        return true;
      }
      return false;
    }

    function sampleGhost(elapsed) {
      if (!bestData || !bestData.frames || bestData.frames.length < 2) return null;
      const frames = bestData.frames;
      if (elapsed >= frames[frames.length - 1][0]) {
        const last = frames[frames.length - 1];
        return { isGhost: true, visible: true, vehicleId: bestData.vehicleId, x: last[1], y: last[2], z: last[3], yaw: last[4], pitch: last[5], roll: 0, groundY: last[2] };
      }
      // Binary search for current frame
      let lo = 0, hi = frames.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (frames[mid][0] <= elapsed) lo = mid;
        else hi = mid - 1;
      }
      const a = frames[lo], b = frames[lo + 1];
      const span = Math.max(0.001, b[0] - a[0]);
      const t = clamp((elapsed - a[0]) / span, 0, 1);
      const dyaw = wrapAngle(b[4] - a[4]);
      return {
        isGhost: true,
        visible: true,
        vehicleId: bestData.vehicleId,
        x: lerp(a[1], b[1], t),
        y: lerp(a[2], b[2], t),
        z: lerp(a[3], b[3], t),
        yaw: wrapAngle(a[4] + dyaw * t),
        pitch: lerp(a[5], b[5], t),
        roll: 0,
        groundY: lerp(a[2], b[2], t)
      };
    }

    return {
      hasGhost: () => !!(bestData && bestData.frames && bestData.frames.length > 2),
      getBestTime: () => bestData ? bestData.time : null,
      resetRecording,
      record,
      saveIfBest,
      sampleGhost
    };
  }

  // Co-Driver Lookahead System (Spec Section 8: 2.0-2.5s ahead, chaining consecutive corners)
  function createCoDriver(track) {
    const notes = track.paceNotes.map(n => ({ ...n, called: false }));
    let activeNote = null;
    let activeTimer = 0;
    let lastSpokenSurfIdx = -1;

    function reset(startS = 0) {
      for (const n of notes) n.called = n.s < startS + 15;
      activeNote = null;
      activeTimer = 0;
      lastSpokenSurfIdx = -1;
    }

    function update(car, dt, onCallout) {
      if (activeTimer > 0) {
        activeTimer -= dt;
        if (activeTimer <= 0) activeNote = null;
      }
      // 2.25 seconds ahead lookahead (exact Spec Section 8: 2.0-2.5s ahead!)
      const lookaheadDist = clamp(car.speed * 2.25, 42, 135);
      const triggerS = car.s + lookaheadDist;

      for (let i = 0; i < notes.length; i++) {
        const n = notes[i];
        if (!n.called && n.s <= triggerS && n.s > car.s - 10) {
          n.called = true;
          let fullSpeech = n.speech;
          let chainText = '';
          if (n.nextChain && !n.nextChain.called) {
            chainText = n.nextChain.text;
            fullSpeech += '、続いて ' + n.nextChain.speech;
          }
          activeNote = { ...n, chainText };
          activeTimer = 2.6;
          if (onCallout) onCallout(activeNote, fullSpeech);
          break;
        }
      }

      // Also alert 55m ahead of major surface transition
      for (let i = 0; i < track.surfaceChanges.length; i++) {
        const sc = track.surfaceChanges[i];
        if (i > lastSpokenSurfIdx && sc.s - car.s < 65 && sc.s - car.s > 20) {
          lastSpokenSurfIdx = i;
          const nextSurf = window.GRAVEL_DATA.SURFACES[sc.to];
          if (nextSurf && onCallout) {
            onCallout({
              dir: 'surface',
              grade: 0,
              text: `路面変化 → ${nextSurf.name}`,
              hazard: nextSurf.shortName,
              badgeColor: nextSurf.badgeColor
            }, `この先、${nextSurf.name}`, true);
          }
          break;
        }
      }

      return activeNote;
    }

    return { reset, update };
  }

  return {
    createCarState,
    stepCarPhysics,
    resetCarToTrack,
    updateCamera,
    computeAIInput,
    resolveCarCollisions,
    createGhostSystem,
    createCoDriver
  };
})();
