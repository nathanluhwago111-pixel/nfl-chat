import React, { useEffect, useRef } from 'react';
import type { AvatarGesture, NathanAvatarConfig } from '../lib/nathanAvatar';

interface NathanAiAvatarCanvasProps {
  config: NathanAvatarConfig;
  analyserRef: React.MutableRefObject<AnalyserNode | null>;
  aiSpeaking: boolean;
  userSpeaking: boolean;
  gesture: AvatarGesture;
  connected: boolean;
  /** Shows a subtle dashed crosshair around the mouth for photo lip-sync alignment */
  showCalibrationGuide?: boolean;
  /** Forces a brief synthetic mouth-motion demo when previewing gestures without live audio */
  demoSpeaking?: boolean;
  className?: string;
}

interface AnimState {
  time: number;
  blinkTimer: number;
  blinkAmount: number; // 0 open -> 1 closed
  nextBlinkAt: number;
  eyeTargetX: number;
  eyeTargetY: number;
  eyeX: number;
  eyeY: number;
  nextGazeAt: number;
  mouthOpen: number;
  mouthWide: number;
  mouthRound: number;
  energy: number;
  headNod: number;
  headTilt: number;
  wavePhase: number;
  explainPhase: number;
  gestureBlend: Record<AvatarGesture, number>;
}

const GESTURE_KEYS: readonly AvatarGesture[] = [
  'idle',
  'wave',
  'explain',
  'laugh',
  'think',
  'nod',
  'surprised',
];

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const n = parseInt(clean.length === 6 ? clean : '8d5b3e', 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r},${g},${b},${alpha})`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function drawHand(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  scale: number,
  flipX: number,
  pose: 'wave' | 'open' | 'think'
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale * flipX, scale);

  // Forearm shadow
  const skinGrad = ctx.createLinearGradient(-16, -24, 18, 22);
  skinGrad.addColorStop(0, '#c0855f');
  skinGrad.addColorStop(0.55, '#a86f4d');
  skinGrad.addColorStop(1, '#845035');

  ctx.fillStyle = skinGrad;
  // Palm
  ctx.beginPath();
  ctx.ellipse(0, 0, 15, 18, 0, 0, Math.PI * 2);
  ctx.fill();

  // Fingers
  const spread = pose === 'wave' ? 0.22 : pose === 'open' ? 0.14 : 0.05;
  const fingerAngles = [-spread * 1.4, -spread * 0.45, spread * 0.45, spread * 1.3];
  const fingerLens = pose === 'think' ? [18, 22, 16, 13] : [20, 24, 22, 18];
  const fingerBaseX = [-10, -3.5, 3.5, 10];
  for (let i = 0; i < 4; i++) {
    ctx.save();
    ctx.translate(fingerBaseX[i], -12);
    ctx.rotate(fingerAngles[i]);
    drawRoundedRect(ctx, -3.6, -fingerLens[i], 7.2, fingerLens[i] + 5, 3.6);
    ctx.fill();
    ctx.restore();
  }

  // Thumb
  ctx.save();
  ctx.translate(-12, 3);
  ctx.rotate(pose === 'think' ? -0.35 : -0.78);
  drawRoundedRect(ctx, -3.8, -16, 7.6, 18, 3.8);
  ctx.fill();
  ctx.restore();

  // Soft knuckle highlight
  ctx.fillStyle = 'rgba(255, 226, 200, 0.18)';
  ctx.beginPath();
  ctx.ellipse(-2, -4, 9, 10, -0.1, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

function drawStudioAvatar(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: AnimState,
  connected: boolean,
  aiSpeaking: boolean
) {
  const cx = w * 0.5;
  const baseUnit = Math.min(w, h);
  const scale = baseUnit / 460;
  const breath = Math.sin(s.time * 1.65) * 3.5;

  // Background ambient studio light
  const bg = ctx.createRadialGradient(cx, h * 0.42, baseUnit * 0.08, cx, h * 0.5, baseUnit * 0.85);
  bg.addColorStop(0, aiSpeaking ? '#12314a' : '#0f2438');
  bg.addColorStop(0.55, '#091624');
  bg.addColorStop(1, '#050c14');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle rim halo behind shoulders when speaking
  if (connected) {
    const haloRadius = baseUnit * (0.34 + s.energy * 0.06);
    const halo = ctx.createRadialGradient(cx, h * 0.42, baseUnit * 0.1, cx, h * 0.42, haloRadius);
    halo.addColorStop(0, `rgba(16, 201, 152, ${0.09 + s.energy * 0.22})`);
    halo.addColorStop(0.55, `rgba(56, 189, 248, ${0.04 + s.energy * 0.1})`);
    halo.addColorStop(1, 'rgba(6, 182, 212, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, w, h);
  }

  // Subtle studio backdrop arcs (clean geometric depth, no clutter)
  ctx.save();
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.arc(cx, h * 0.45, baseUnit * 0.38, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, h * 0.45, baseUnit * 0.48, -0.7, Math.PI + 0.7);
  ctx.stroke();
  ctx.restore();

  const waveW = s.gestureBlend.wave;
  const explainW = s.gestureBlend.explain;
  const laughW = s.gestureBlend.laugh;
  const thinkW = s.gestureBlend.think;
  const nodW = s.gestureBlend.nod;
  const surprisedW = s.gestureBlend.surprised;

  const laughBounce = laughW * Math.abs(Math.sin(s.time * 10.5)) * 7;
  const bodyY = h * 0.54 + breath * scale - laughBounce * scale;

  ctx.save();
  ctx.translate(cx, bodyY);
  ctx.scale(scale, scale);

  // Shoulders & Torso (modern dark slate hoodie/sweater with subtle seam)
  const torsoGrad = ctx.createLinearGradient(-150, 70, 150, 260);
  torsoGrad.addColorStop(0, '#1e324a');
  torsoGrad.addColorStop(0.5, '#152538');
  torsoGrad.addColorStop(1, '#0e1928');
  ctx.fillStyle = torsoGrad;
  ctx.beginPath();
  ctx.moveTo(-165, 250);
  ctx.bezierCurveTo(-160, 125, -125, 86, -48, 72);
  ctx.lineTo(48, 72);
  ctx.bezierCurveTo(125, 86, 160, 125, 165, 250);
  ctx.closePath();
  ctx.fill();

  // Subtle shoulder rim light
  ctx.strokeStyle = aiSpeaking
    ? `rgba(16, 201, 152, ${0.22 + s.energy * 0.35})`
    : 'rgba(148, 163, 184, 0.16)';
  ctx.lineWidth = 2;
  ctx.stroke();

  // Inner crew-neck collar highlight
  ctx.fillStyle = '#0f1b2a';
  ctx.beginPath();
  ctx.ellipse(0, 76, 46, 24, 0, 0, Math.PI);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(0, 76, 46, 24, 0, 0.15, Math.PI - 0.15);
  ctx.stroke();

  // Neck
  const neckGrad = ctx.createLinearGradient(-32, 16, 32, 85);
  neckGrad.addColorStop(0, '#875336');
  neckGrad.addColorStop(0.45, '#a46b49');
  neckGrad.addColorStop(1, '#78462c');
  ctx.fillStyle = neckGrad;
  drawRoundedRect(ctx, -28, 18, 56, 72, 20);
  ctx.fill();

  // Chin cast shadow on neck
  ctx.fillStyle = 'rgba(35, 16, 8, 0.34)';
  ctx.beginPath();
  ctx.ellipse(0, 44, 30, 18, 0, 0, Math.PI);
  ctx.fill();

  // Head transform (breathing, nod, tilt, laugh, surprised)
  const nodAngle = s.headNod * 0.08 + nodW * Math.sin(s.time * 5.2) * 0.045;
  const tiltAngle =
    s.headTilt * 0.09 +
    thinkW * -0.11 +
    waveW * 0.06 +
    laughW * Math.sin(s.time * 4.5) * 0.055;
  const headDropY = nodW * Math.sin(s.time * 5.2) * 5 - surprisedW * 6 + laughW * 2;

  ctx.save();
  ctx.translate(0, -48 + headDropY);
  ctx.rotate(tiltAngle);
  ctx.scale(1, 1 + nodAngle * 0.08);

  // Ears
  const earGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
  earGrad.addColorStop(0, '#b27753');
  earGrad.addColorStop(1, '#845136');
  ctx.fillStyle = earGrad;
  ctx.beginPath();
  ctx.ellipse(-74, 4, 13, 21, -0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(74, 4, 13, 21, 0.12, 0, Math.PI * 2);
  ctx.fill();
  // Inner ear shade
  ctx.fillStyle = 'rgba(58, 28, 15, 0.38)';
  ctx.beginPath();
  ctx.ellipse(-74, 5, 6, 12, -0.12, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(74, 5, 6, 12, 0.12, 0, Math.PI * 2);
  ctx.fill();

  // Head shape
  const faceGrad = ctx.createRadialGradient(-18, -22, 18, 0, 6, 98);
  faceGrad.addColorStop(0, '#c88d65');
  faceGrad.addColorStop(0.58, '#a9704c');
  faceGrad.addColorStop(1, '#7f4c31');
  ctx.fillStyle = faceGrad;
  ctx.beginPath();
  ctx.moveTo(-72, -16);
  ctx.bezierCurveTo(-74, -84, -46, -112, 0, -112);
  ctx.bezierCurveTo(46, -112, 74, -84, 72, -16);
  ctx.bezierCurveTo(72, 42, 48, 86, 0, 92);
  ctx.bezierCurveTo(-48, 86, -72, 42, -72, -16);
  ctx.closePath();
  ctx.fill();

  // Soft cheek warmth
  ctx.fillStyle = 'rgba(216, 112, 92, 0.16)';
  ctx.beginPath();
  ctx.ellipse(-40, 20, 18, 11, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(40, 20, 18, 11, 0.1, 0, Math.PI * 2);
  ctx.fill();

  // Hair (clean modern fade/short crop)
  const hairGrad = ctx.createLinearGradient(-70, -120, 60, -40);
  hairGrad.addColorStop(0, '#191d26');
  hairGrad.addColorStop(0.5, '#12151c');
  hairGrad.addColorStop(1, '#0b0d12');
  ctx.fillStyle = hairGrad;
  ctx.beginPath();
  ctx.moveTo(-74, -22);
  ctx.bezierCurveTo(-80, -76, -60, -124, 0, -124);
  ctx.bezierCurveTo(60, -124, 80, -76, 74, -22);
  ctx.lineTo(68, -28);
  ctx.bezierCurveTo(66, -62, 52, -76, 36, -76);
  ctx.quadraticCurveTo(0, -82, -36, -76);
  ctx.bezierCurveTo(-52, -76, -66, -62, -68, -28);
  ctx.closePath();
  ctx.fill();

  // Hair subtle highlight sheen
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(0, -74, 52, Math.PI + 0.55, Math.PI * 2 - 0.6);
  ctx.stroke();

  // Subtle neat beard / jawline definition
  ctx.fillStyle = 'rgba(20, 16, 16, 0.28)';
  ctx.beginPath();
  ctx.moveTo(-64, 18);
  ctx.bezierCurveTo(-60, 66, -34, 88, 0, 91);
  ctx.bezierCurveTo(34, 88, 60, 66, 64, 18);
  ctx.bezierCurveTo(56, 48, 36, 70, 0, 72);
  ctx.bezierCurveTo(-36, 70, -56, 48, -64, 18);
  ctx.closePath();
  ctx.fill();

  // Eyebrows
  const browLift =
    surprisedW * 10 +
    explainW * Math.sin(s.time * 4.2) * 3.5 +
    s.energy * 5 +
    laughW * 3 -
    thinkW * 2;
  const thinkAsym = thinkW * 7;
  ctx.strokeStyle = '#181415';
  ctx.lineWidth = 5.5;
  ctx.lineCap = 'round';

  // Left brow
  ctx.beginPath();
  ctx.moveTo(-48, -26 - browLift + thinkAsym * 0.35);
  ctx.quadraticCurveTo(-30, -35 - browLift + thinkAsym * 0.4, -14, -27 - browLift);
  ctx.stroke();

  // Right brow
  ctx.beginPath();
  ctx.moveTo(14, -27 - browLift - thinkAsym * 0.4);
  ctx.quadraticCurveTo(30, -36 - browLift - thinkAsym * 0.7, 48, -26 - browLift - thinkAsym * 0.2);
  ctx.stroke();

  // Eyes (with blinking, laugh crescents, and natural gaze)
  const eyePositions = [-30, 30];
  for (const ex of eyePositions) {
    const ey = -4;
    if (laughW > 0.55) {
      // Happy crescent laughing eyes
      ctx.strokeStyle = '#181415';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.arc(ex, ey + 3, 11, Math.PI + 0.3, Math.PI * 2 - 0.3);
      ctx.stroke();
    } else {
      const openHeight = Math.max(0.1, (1 - s.blinkAmount) * (1 + surprisedW * 0.22));
      ctx.save();
      ctx.translate(ex, ey);
      ctx.scale(1, openHeight);

      // Sclera
      ctx.fillStyle = '#f8fafc';
      ctx.beginPath();
      ctx.ellipse(0, 0, 13, 9.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Clip iris inside eye
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(0, 0, 12.5, 9.2, 0, 0, Math.PI * 2);
      ctx.clip();

      const gazeX = s.eyeX * 3.5;
      const gazeY = s.eyeY * 2.2;
      // Iris
      ctx.fillStyle = '#3b2417';
      ctx.beginPath();
      ctx.arc(gazeX, gazeY, 6.2, 0, Math.PI * 2);
      ctx.fill();
      // Pupil
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(gazeX, gazeY, 3.4, 0, Math.PI * 2);
      ctx.fill();
      // Catchlight
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(gazeX + 2.2, gazeY - 2.3, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // Upper eyelid crease
      ctx.strokeStyle = '#251714';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.arc(0, 1, 13, Math.PI + 0.22, Math.PI * 2 - 0.22);
      ctx.stroke();

      ctx.restore();
    }
  }

  // Nose bridge & soft sculpted nostrils
  ctx.strokeStyle = 'rgba(72, 36, 18, 0.45)';
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-1, -4);
  ctx.quadraticCurveTo(4, 15, 0, 22);
  ctx.quadraticCurveTo(-8, 26, -12, 21);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(8, 21, 4.5, 0.1, Math.PI - 0.2);
  ctx.stroke();

  // Subtle nose bridge highlight
  ctx.fillStyle = 'rgba(255, 228, 206, 0.18)';
  ctx.beginPath();
  ctx.ellipse(-2, 7, 3.2, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  // Real-time lip-sync mouth (multi-viseme!)
  const mouthY = 47;
  const openAmt = clamp(
    s.mouthOpen + laughW * 0.42 + surprisedW * 0.28,
    0,
    1
  );
  const wideAmt = clamp(1 + s.mouthWide * 0.34 - s.mouthRound * 0.36 + laughW * 0.25, 0.62, 1.48);
  const smileCurve = clamp(0.45 + laughW * 0.85 + waveW * 0.38 + (1 - openAmt) * 0.15 - surprisedW * 0.3, -0.1, 1.2);
  const halfW = 24 * wideAmt;
  const openH = openAmt * 18;

  if (openAmt < 0.08) {
    // Relaxed warm smile
    ctx.strokeStyle = '#5a2b25';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-halfW, mouthY - smileCurve * 3);
    ctx.quadraticCurveTo(0, mouthY + 6 + smileCurve * 7, halfW, mouthY - smileCurve * 3);
    ctx.stroke();

    // Subtle lower lip fullness
    ctx.strokeStyle = 'rgba(232, 152, 134, 0.32)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-halfW * 0.45, mouthY + 6.5 + smileCurve * 4);
    ctx.quadraticCurveTo(0, mouthY + 11 + smileCurve * 4.5, halfW * 0.45, mouthY + 6.5 + smileCurve * 4);
    ctx.stroke();
  } else {
    // Articulated speaking mouth cavity
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(-halfW, mouthY - smileCurve * 2.5);
    ctx.quadraticCurveTo(0, mouthY - 5 - openH * 0.22, halfW, mouthY - smileCurve * 2.5);
    ctx.quadraticCurveTo(
      0,
      mouthY + 6 + openH * 1.12 + smileCurve * 3.5,
      -halfW,
      mouthY - smileCurve * 2.5
    );
    ctx.closePath();

    // Deep mouth interior
    ctx.fillStyle = '#381518';
    ctx.fill();

    ctx.save();
    ctx.clip();
    // Upper teeth
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(-halfW * 0.78, mouthY - 5 - openH * 0.15, halfW * 1.56, 6.2 + openH * 0.18);
    // Warm tongue
    ctx.fillStyle = '#c25c61';
    ctx.beginPath();
    ctx.ellipse(0, mouthY + 7 + openH * 0.78, halfW * 0.65, 8 + openH * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Lip outline
    ctx.strokeStyle = '#6c342e';
    ctx.lineWidth = 3.2;
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore(); // end head transform

  // Articulated arms & hands for live gestures!
  if (waveW > 0.04) {
    const waveOsc = Math.sin(s.wavePhase * 8.2) * 0.32;
    const armX = lerp(132, 118, waveW);
    const armY = lerp(220, 42, waveW);
    ctx.save();
    ctx.globalAlpha = clamp(waveW * 1.4, 0, 1);
    drawHand(ctx, armX, armY, 0.22 + waveOsc, 1.05, 1, 'wave');
    ctx.restore();
  }

  if (explainW > 0.04) {
    const bobL = Math.sin(s.explainPhase * 4.1) * 14;
    const bobR = Math.cos(s.explainPhase * 3.7) * 14;
    const liftY = lerp(230, 118, explainW);
    ctx.save();
    ctx.globalAlpha = clamp(explainW * 1.35, 0, 1);
    drawHand(ctx, -108, liftY + bobL * (0.4 + s.energy * 0.9), -0.25 + s.energy * 0.18, 0.96, -1, 'open');
    drawHand(ctx, 108, liftY + bobR * (0.4 + s.energy * 0.9), 0.25 - s.energy * 0.18, 0.96, 1, 'open');
    ctx.restore();
  }

  if (thinkW > 0.04) {
    const handX = lerp(100, 34, thinkW);
    const handY = lerp(200, 46, thinkW);
    ctx.save();
    ctx.globalAlpha = clamp(thinkW * 1.3, 0, 1);
    drawHand(ctx, handX, handY, -0.35, 0.92, 1, 'think');
    ctx.restore();
  }

  ctx.restore(); // end studio coordinate space
}

function drawPhotoAvatar(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  s: AnimState,
  config: NathanAvatarConfig,
  img: HTMLImageElement,
  connected: boolean,
  aiSpeaking: boolean,
  showCalibrationGuide: boolean
) {
  const cx = w * 0.5;
  const cy = h * 0.5;

  // Ambient studio backdrop matched softly to photo skin/tone
  const bg = ctx.createRadialGradient(cx, cy * 0.85, Math.min(w, h) * 0.1, cx, cy, Math.max(w, h) * 0.78);
  bg.addColorStop(0, aiSpeaking ? '#123044' : '#102133');
  bg.addColorStop(1, '#060d16');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle responsive portrait frame size (fills nicely on both mobile & desktop)
  const frameSize = Math.min(w * 0.92, h * 0.88);
  const frameX = (w - frameSize) / 2;
  const frameY = (h - frameSize) / 2;

  const waveW = s.gestureBlend.wave;
  const laughW = s.gestureBlend.laugh;
  const thinkW = s.gestureBlend.think;
  const nodW = s.gestureBlend.nod;
  const surprisedW = s.gestureBlend.surprised;

  // Head/camera motion parallax driven by voice energy & gesture
  const breathScale = 1 + Math.sin(s.time * 1.65) * 0.012 + s.energy * 0.018 + surprisedW * 0.025;
  const tx = Math.sin(s.time * 0.9) * 2.5;
  const ty =
    Math.sin(s.time * 1.65) * 3 +
    nodW * Math.sin(s.time * 5.2) * 5.5 -
    laughW * Math.abs(Math.sin(s.time * 10.5)) * 6 -
    s.energy * 4;
  const rot =
    s.headTilt * 0.032 +
    thinkW * -0.045 +
    waveW * Math.sin(s.wavePhase * 6.5) * 0.028 +
    laughW * Math.sin(s.time * 4.5) * 0.03;

  // Speaking glow ring around portrait
  if (connected) {
    ctx.save();
    drawRoundedRect(ctx, frameX - 4, frameY - 4, frameSize + 8, frameSize + 8, 32);
    ctx.strokeStyle = aiSpeaking
      ? `rgba(16, 201, 152, ${0.32 + s.energy * 0.55})`
      : 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = aiSpeaking ? 2.5 + s.energy * 2 : 1.5;
    ctx.stroke();
    ctx.restore();
  }

  // Clipped portrait stage
  ctx.save();
  drawRoundedRect(ctx, frameX, frameY, frameSize, frameSize, 28);
  ctx.clip();

  ctx.translate(cx + tx, cy + ty);
  ctx.rotate(rot);
  ctx.scale(breathScale, breathScale);
  ctx.translate(-cx, -cy);

  // Draw base photo filling frame
  ctx.drawImage(img, frameX, frameY, frameSize, frameSize);

  const mouthCx = frameX + config.mouthX * frameSize;
  const mouthCy = frameY + config.mouthY * frameSize;
  const mouthW = config.mouthWidth * frameSize;
  const openAmt = clamp(s.mouthOpen + laughW * 0.35 + surprisedW * 0.22, 0, 1);
  const wideFactor = clamp(1 + s.mouthWide * 0.22 - s.mouthRound * 0.25 + laughW * 0.14, 0.72, 1.32);
  const halfW = (mouthW * 0.5) * wideFactor;
  const maxOpenPx = mouthW * 0.34;
  const openPx = openAmt * maxOpenPx;

  // Photographic jaw-drop displacement slice beneath mouth line (subtle, natural!)
  if (openPx > 1.2) {
    const srcImgSize = img.naturalWidth || img.width;
    const jawStartYNorm = clamp(config.mouthY + 0.008, 0.3, 0.9);
    const jawHeightNorm = Math.min(0.28, 1 - jawStartYNorm);
    const srcY = jawStartYNorm * srcImgSize;
    const srcH = jawHeightNorm * srcImgSize;
    const srcX = clamp(config.mouthX - config.mouthWidth * 0.95, 0, 0.85) * srcImgSize;
    const srcW = Math.min(srcImgSize - srcX, config.mouthWidth * 1.9 * srcImgSize);

    const destX = frameX + (srcX / srcImgSize) * frameSize;
    const destY = frameY + jawStartYNorm * frameSize + openPx * 0.55;
    const destW = (srcW / srcImgSize) * frameSize;
    const destH = jawHeightNorm * frameSize;

    // Soft elliptical clip so jaw blend never shows hard edges
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(
      mouthCx,
      mouthCy + destH * 0.42 + openPx * 0.35,
      destW * 0.48,
      destH * 0.55,
      0,
      0,
      Math.PI * 2
    );
    ctx.clip();
    ctx.globalAlpha = clamp(0.65 + openAmt * 0.3, 0, 0.92);
    ctx.drawImage(img, srcX, srcY, srcW, srcH, destX, destY, destW, destH);
    ctx.restore();

    // Inner lip-sync cavity matched to the uploaded photo's sampled lip/skin tones
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(mouthCx - halfW, mouthCy);
    ctx.quadraticCurveTo(mouthCx, mouthCy - openPx * 0.28, mouthCx + halfW, mouthCy);
    ctx.quadraticCurveTo(mouthCx, mouthCy + openPx * 0.98 + 2, mouthCx - halfW, mouthCy);
    ctx.closePath();

    const mouthGrad = ctx.createLinearGradient(mouthCx, mouthCy - openPx * 0.2, mouthCx, mouthCy + openPx);
    mouthGrad.addColorStop(0, 'rgba(32, 12, 16, 0.88)');
    mouthGrad.addColorStop(0.55, 'rgba(54, 18, 22, 0.9)');
    mouthGrad.addColorStop(1, hexToRgba(config.lipHex, 0.85));
    ctx.fillStyle = mouthGrad;
    ctx.fill();

    // Soft upper teeth peek during loud vowel peaks
    if (openAmt > 0.28) {
      ctx.save();
      ctx.clip();
      ctx.fillStyle = `rgba(241, 245, 249, ${clamp((openAmt - 0.22) * 0.85, 0, 0.72)})`;
      ctx.fillRect(mouthCx - halfW * 0.68, mouthCy - openPx * 0.14, halfW * 1.36, openPx * 0.28 + 1.5);
      // Warm lower tongue hint
      ctx.fillStyle = 'rgba(176, 86, 92, 0.55)';
      ctx.beginPath();
      ctx.ellipse(mouthCx, mouthCy + openPx * 0.68, halfW * 0.52, openPx * 0.3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Feathered lip contour
    ctx.strokeStyle = hexToRgba(config.lipHex, 0.55);
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.restore();
  }

  // Subtle soft eyelid blink synced relative to mouth position (estimated face ratio)
  if (s.blinkAmount > 0.12 && !showCalibrationGuide) {
    const eyeY = mouthCy - mouthW * 1.28;
    const eyeSpread = mouthW * 0.66;
    const eyeW = mouthW * 0.34;
    const eyeH = mouthW * 0.18 * s.blinkAmount;
    ctx.save();
    ctx.fillStyle = hexToRgba(config.skinHex, clamp(s.blinkAmount * 0.72, 0, 0.72));
    ctx.beginPath();
    ctx.ellipse(mouthCx - eyeSpread, eyeY, eyeW, eyeH, 0, 0, Math.PI * 2);
    ctx.ellipse(mouthCx + eyeSpread, eyeY, eyeW, eyeH, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Subtle vignette scrim for legibility
  const vig = ctx.createRadialGradient(
    cx,
    cy,
    frameSize * 0.28,
    cx,
    cy,
    frameSize * 0.72
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(4,9,16,0.48)');
  ctx.fillStyle = vig;
  ctx.fillRect(frameX, frameY, frameSize, frameSize);

  ctx.restore(); // end photo clip

  // Interactive calibration guide overlay (when aligning mouth inside Setup Drawer)
  if (showCalibrationGuide) {
    const mouthCxG = frameX + config.mouthX * frameSize;
    const mouthCyG = frameY + config.mouthY * frameSize;
    const mouthWG = config.mouthWidth * frameSize;
    ctx.save();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.ellipse(mouthCxG, mouthCyG, mouthWG * 0.54, mouthWG * 0.22, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(mouthCxG, mouthCyG, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Subtle expressive waving / explaining / thinking hand badge cue on photo avatar
  if (!showCalibrationGuide) {
    if (waveW > 0.08) {
      ctx.save();
      ctx.globalAlpha = clamp(waveW * 1.2, 0, 0.95);
      drawHand(
        ctx,
        frameX + frameSize - 42,
        frameY + frameSize - 46,
        Math.sin(s.wavePhase * 8.2) * 0.34,
        0.72 * (frameSize / 340),
        1,
        'wave'
      );
      ctx.restore();
    } else if (thinkW > 0.08) {
      ctx.save();
      ctx.globalAlpha = clamp(thinkW * 1.15, 0, 0.92);
      drawHand(
        ctx,
        frameX + frameSize - 46,
        frameY + frameSize - 46,
        -0.3,
        0.66 * (frameSize / 340),
        1,
        'think'
      );
      ctx.restore();
    } else if (s.gestureBlend.explain > 0.1) {
      const explainAmt = s.gestureBlend.explain;
      ctx.save();
      ctx.globalAlpha = clamp(explainAmt * 1.15, 0, 0.92);
      const bob = Math.sin(s.explainPhase * 4.2) * 7;
      drawHand(
        ctx,
        frameX + 46,
        frameY + frameSize - 42 + bob,
        -0.22 + s.energy * 0.15,
        0.62 * (frameSize / 340),
        -1,
        'open'
      );
      drawHand(
        ctx,
        frameX + frameSize - 46,
        frameY + frameSize - 42 - bob,
        0.22 - s.energy * 0.15,
        0.62 * (frameSize / 340),
        1,
        'open'
      );
      ctx.restore();
    }
  }
}

export const NathanAiAvatarCanvas: React.FC<NathanAiAvatarCanvasProps> = ({
  config,
  analyserRef,
  aiSpeaking,
  userSpeaking,
  gesture,
  connected,
  showCalibrationGuide = false,
  demoSpeaking = false,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const photoImgRef = useRef<HTMLImageElement | null>(null);
  const photoUrlRef = useRef<string | undefined>(undefined);

  const propsRef = useRef({
    config,
    aiSpeaking,
    userSpeaking,
    gesture,
    connected,
    showCalibrationGuide,
    demoSpeaking,
  });
  propsRef.current = {
    config,
    aiSpeaking,
    userSpeaking,
    gesture,
    connected,
    showCalibrationGuide,
    demoSpeaking,
  };

  useEffect(() => {
    if (config.mode !== 'photo' || !config.photoDataUrl) {
      photoImgRef.current = null;
      photoUrlRef.current = undefined;
      return;
    }
    if (photoUrlRef.current === config.photoDataUrl && photoImgRef.current) return;
    photoUrlRef.current = config.photoDataUrl;
    const img = new Image();
    img.onload = () => {
      if (photoUrlRef.current === config.photoDataUrl) {
        photoImgRef.current = img;
      }
    };
    img.src = config.photoDataUrl;
  }, [config.mode, config.photoDataUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const freqData = new Uint8Array(128);
    const timeData = new Uint8Array(128);

    const state: AnimState = {
      time: 0,
      blinkTimer: 0,
      blinkAmount: 0,
      nextBlinkAt: 2.8,
      eyeTargetX: 0,
      eyeTargetY: 0,
      eyeX: 0,
      eyeY: 0,
      nextGazeAt: 2.2,
      mouthOpen: 0,
      mouthWide: 0,
      mouthRound: 0,
      energy: 0,
      headNod: 0,
      headTilt: 0,
      wavePhase: 0,
      explainPhase: 0,
      gestureBlend: {
        idle: 1,
        wave: 0,
        explain: 0,
        laugh: 0,
        think: 0,
        nod: 0,
        surprised: 0,
      },
    };

    let rafId = 0;
    let lastTs = performance.now();
    let cssW = 1;
    let cssH = 1;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      cssW = Math.max(1, rect.width);
      cssH = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const targetW = Math.max(1, Math.floor(cssW * dpr));
      const targetH = Math.max(1, Math.floor(cssH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(canvas);

    const frame = (ts: number) => {
      if (typeof document !== 'undefined' && document.hidden) {
        lastTs = ts;
        rafId = window.requestAnimationFrame(frame);
        return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
      lastTs = ts;
      const p = propsRef.current;

      state.time += dt;
      state.wavePhase += dt;
      state.explainPhase += dt;

      // Audio-driven viseme analysis from live Web Audio AnalyserNode
      let rawOpen = 0;
      let rawWide = 0;
      let rawRound = 0;
      let rawEnergy = 0;

      const analyser = analyserRef.current;
      if (analyser && (p.aiSpeaking || !p.connected)) {
        try {
          analyser.getByteTimeDomainData(timeData);
          analyser.getByteFrequencyData(freqData);
          let sumSq = 0;
          for (let i = 0; i < timeData.length; i++) {
            const v = (timeData[i] - 128) / 128;
            sumSq += v * v;
          }
          const rms = Math.sqrt(sumSq / timeData.length);

          let low = 0;
          let mid = 0;
          let high = 0;
          for (let i = 1; i < 8; i++) low += freqData[i];
          for (let i = 8; i < 24; i++) mid += freqData[i];
          for (let i = 24; i < 52; i++) high += freqData[i];
          low /= 7 * 255;
          mid /= 16 * 255;
          high /= 28 * 255;

          rawEnergy = clamp(rms * 4.4, 0, 1);
          rawOpen = clamp((rms * 4.8 + mid * 0.55) * 0.92, 0, 1);
          rawWide = clamp((high - low * 0.45) * 2.2, 0, 1);
          rawRound = clamp((low - high * 0.35) * 1.9, 0, 1);
        } catch {
          // Ignore transient analyser read failure
        }
      }

      // Synthetic lip-sync pulse strictly for user-triggered preview button
      if (p.demoSpeaking && rawOpen < 0.08) {
        const syllables =
          Math.abs(Math.sin(state.time * 7.8)) * 0.65 +
          Math.abs(Math.sin(state.time * 13.4)) * 0.35;
        rawOpen = clamp(syllables * 0.78, 0, 0.92);
        rawEnergy = rawOpen * 0.7;
        rawWide = Math.max(0, Math.sin(state.time * 4.1) * 0.7);
        rawRound = Math.max(0, Math.cos(state.time * 3.7) * 0.65);
      }

      // Smooth spring interpolation for crisp natural lip movement
      const atk = 0.36;
      const rel = 0.19;
      state.mouthOpen = lerp(state.mouthOpen, rawOpen, rawOpen > state.mouthOpen ? atk : rel);
      state.mouthWide = lerp(state.mouthWide, rawWide, 0.2);
      state.mouthRound = lerp(state.mouthRound, rawRound, 0.2);
      state.energy = lerp(state.energy, rawEnergy, 0.24);

      // Gentle head motion matching speaker rhythm
      const targetNod =
        p.aiSpeaking
          ? Math.sin(state.time * 3.2) * (0.25 + state.energy * 0.65)
          : p.userSpeaking
            ? Math.sin(state.time * 4.1) * 0.45
            : 0;
      const targetTilt = p.userSpeaking
        ? 0.28
        : p.aiSpeaking
          ? Math.sin(state.time * 1.15) * 0.26
          : Math.sin(state.time * 0.55) * 0.12;
      state.headNod = lerp(state.headNod, prefersReduced ? 0 : targetNod, 0.08);
      state.headTilt = lerp(state.headTilt, prefersReduced ? 0 : targetTilt, 0.05);

      // Natural blinking cadence
      state.blinkTimer += dt;
      if (state.blinkTimer >= state.nextBlinkAt) {
        const elapsed = state.blinkTimer - state.nextBlinkAt;
        if (elapsed < 0.09) {
          state.blinkAmount = elapsed / 0.09;
        } else if (elapsed < 0.19) {
          state.blinkAmount = 1 - (elapsed - 0.09) / 0.1;
        } else {
          state.blinkAmount = 0;
          state.blinkTimer = 0;
          state.nextBlinkAt = 2.6 + Math.random() * 3.2;
        }
      }

      // Subtle natural eye gaze shift
      if (state.time >= state.nextGazeAt) {
        state.eyeTargetX = (Math.random() - 0.5) * 0.9;
        state.eyeTargetY = (Math.random() - 0.5) * 0.55;
        state.nextGazeAt = state.time + 2.2 + Math.random() * 2.8;
      }
      state.eyeX = lerp(state.eyeX, state.eyeTargetX, 0.06);
      state.eyeY = lerp(state.eyeY, state.eyeTargetY, 0.06);

      // Smoothly blend active gesture
      const activeGesture: AvatarGesture =
        p.gesture !== 'idle'
          ? p.gesture
          : p.aiSpeaking && state.energy > 0.16
            ? 'explain'
            : p.userSpeaking
              ? 'nod'
              : 'idle';

      for (let i = 0; i < GESTURE_KEYS.length; i++) {
        const k = GESTURE_KEYS[i];
        const target = k === activeGesture ? 1 : 0;
        state.gestureBlend[k] = lerp(state.gestureBlend[k], target, 0.1);
      }

      const w = cssW;
      const h = cssH;
      ctx.clearRect(0, 0, w, h);

      if (p.config.mode === 'photo' && photoImgRef.current) {
        drawPhotoAvatar(
          ctx,
          w,
          h,
          state,
          p.config,
          photoImgRef.current,
          p.connected,
          p.aiSpeaking || p.demoSpeaking,
          p.showCalibrationGuide
        );
      } else {
        drawStudioAvatar(ctx, w, h, state, p.connected, p.aiSpeaking || p.demoSpeaking);
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [analyserRef]);

  return (
    <canvas
      ref={canvasRef}
      className={`block h-full w-full ${className}`}
      aria-label="Nathan AI animated video avatar"
    />
  );
};
