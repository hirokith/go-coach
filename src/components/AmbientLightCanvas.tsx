/**
 * VR 东方幽室体积光场与香篆微尘（AmbientLightCanvas）
 *
 * - 夜弈暖灯模式：深墨幽室中斜射的花窗暖光束（Shoji Volumetric Light Rays）+ 双层焦外香篆金尘萤粒 + 案头木泽暖池；
 * - 昼弈茶室模式：温润宣纸轩窗斜阳 + 微风竹影摇曳斑驳光影（Dappled Bamboo Sunlight）；
 * - 叠加 `.go-vr-vignette` 光学镜头景深暗角层，强化第一人称坐案对弈临场感；
 * - 节流与降级：分辨率 clamp(dpr * 0.55, 0.55, 1.1)、帧间隔 >= 36ms (~28fps)、
 *   页面隐藏时停止绘制、reduced-motion 仅绘制一帧静态光场、无 WebGL2 自动回退 CSS 光晕。
 */
import React, { useEffect, useRef, useState } from 'react';
import type { GoThemeMode } from '../core/theme';

const VERT_SRC = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG_SRC = `#version 300 es
precision highp float;
uniform vec2 uRes;
uniform float uScale;
uniform float uTime;
uniform float uDayMix;
uniform vec2 uMouse;
out vec4 o;

const vec3 NIGHT_INK = vec3(0.024, 0.022, 0.028);
const vec3 NIGHT_WOOD = vec3(0.085, 0.052, 0.028);
const vec3 DAY_PAPER = vec3(0.950, 0.928, 0.888);
const vec3 EMBER = vec3(1.0, 0.44, 0.11);
const vec3 TUNGSTEN = vec3(1.0, 0.72, 0.34);
const vec3 FILAMENT = vec3(1.0, 0.92, 0.76);
const vec3 COOL_MOON = vec3(0.46, 0.59, 0.88);
const vec3 BAMBOO_SHADE = vec3(0.68, 0.60, 0.48);

float h21(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

vec2 h22(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x),
    mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * noise(p);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  return s;
}

// 悬浮香篆金尘萤粒（双层不同焦距与视差系数，模拟 VR 空气深度）
float dustLayer(vec2 q, float t, float scale, float speed, float soft, float seed) {
  vec2 uv = q * scale + vec2(t * speed * 0.35, -t * speed);
  vec2 id = floor(uv);
  vec2 f = fract(uv) - 0.5;
  vec2 rnd = h22(id + seed);
  vec2 pos = (rnd - 0.5) * 0.62 + 0.08 * vec2(sin(t * 0.5 + rnd.x * 6.28), cos(t * 0.4 + rnd.y * 6.28));
  float d = length(f - pos);
  float twinkle = 0.45 + 0.55 * sin(t * (0.9 + rnd.x * 1.4) + rnd.y * 18.0);
  float active = smoothstep(0.62, 0.92, rnd.x);
  return (1.0 - smoothstep(soft * 0.12, soft, d)) * twinkle * active;
}

void main() {
  vec2 vp = uRes / max(uScale, 0.001);
  vec2 px = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / max(uScale, 0.001);
  vec2 uv = px / max(vp, vec2(1.0));
  float aspect = vp.x / max(vp.y, 1.0);
  vec2 q = vec2(uv.x * aspect, uv.y);
  vec2 mNorm = clamp(uMouse / max(vp, vec2(1.0)), 0.0, 1.0) - 0.5;
  float t = uTime;

  // —— 夜弈幽室：花窗斜射体积暖光束 + 案头木泽 + 远近焦外金尘 ——
  vec2 rayCenter = vec2(0.5 * aspect, -0.18) + mNorm * vec2(-0.08, -0.04);
  vec2 toRay = q - rayCenter;
  float angle = atan(toRay.x, toRay.y);
  float radial = length(toRay);
  float beamCone = exp(-toRay.x * toRay.x * 2.1) * exp(-radial * 0.68);
  // 极柔和的花窗棂格散射光束
  float latticeWave = 0.5 + 0.5 * sin(angle * 9.5 + fbm(q * 2.2 + t * 0.04) * 1.1);
  float rays = smoothstep(0.18, 0.92, latticeWave) * beamCone;
  float mist = fbm(q * 1.85 + vec2(t * 0.025, -t * 0.018));

  // 中央棋案顶部暖灯晕（聚光聚焦）
  vec2 lamp = vec2(0.5 * aspect, 0.28) + mNorm * vec2(-0.06, -0.03);
  float lampGlow = exp(-dot(q - lamp, q - lamp) * 2.4);
  // 右上远景冷月窗影
  vec2 moon = vec2(0.92 * aspect, 0.14);
  float moonGlow = exp(-dot(q - moon, q - moon) * 4.2);
  // 底部榻榻米/黑漆棋案漫反射地平线
  float tableBand = smoothstep(0.58, 1.05, uv.y);

  // 隐约的远景花窗几何暗纹（低透明度，绝不抢戏）
  vec2 shojiUv = q * 2.8 + mNorm * 0.035;
  vec2 shojiCell = abs(fract(shojiUv) - 0.5);
  float shojiLine = smoothstep(0.475, 0.495, max(shojiCell.x, shojiCell.y));
  float shojiMask = exp(-dot(uv - vec2(0.5, 0.42), uv - vec2(0.5, 0.42)) * 1.4);

  // 双层香篆微尘（前景清晰微粒 + 背景散景光斑）
  float dFar = dustLayer(q + mNorm * 0.025, t, 5.5, 0.055, 0.26, 3.1);
  float dNear = dustLayer(q + mNorm * 0.08, t, 10.5, 0.11, 0.11, 17.7);

  vec3 nightCol = mix(NIGHT_INK, NIGHT_WOOD, tableBand * 0.65);
  nightCol += EMBER * rays * (0.14 + 0.13 * mist);
  nightCol += TUNGSTEN * lampGlow * (0.18 + 0.09 * mist);
  nightCol += FILAMENT * exp(-dot(q - lamp, q - lamp) * 14.0) * 0.065;
  nightCol += COOL_MOON * moonGlow * (0.06 + 0.04 * mist);
  nightCol += TUNGSTEN * shojiLine * (1.0 - shojiMask) * 0.042;
  nightCol += mix(TUNGSTEN, FILAMENT, 0.55) * (dFar * 0.20 + dNear * 0.42) * (0.55 + 0.45 * beamCone);

  // —— 昼弈茶室：轩窗斜阳 + 微风竹影斑驳 ——
  vec2 sunOrigin = vec2(0.18 * aspect, 0.08) + mNorm * vec2(-0.04, -0.02);
  float sunWash = exp(-dot(q - sunOrigin, q - sunOrigin) * 1.35);
  float breeze = fbm(vec2(q.x * 2.2 - q.y * 1.4 + t * 0.05, q.y * 3.1 + sin(t * 0.25) * 0.25));
  float bambooShadow = smoothstep(0.46, 0.78, breeze) * smoothstep(0.0, 0.75, uv.x);
  float dDay = dustLayer(q + mNorm * 0.04, t, 7.5, 0.07, 0.16, 41.3);

  vec3 dayCol = DAY_PAPER;
  dayCol += vec3(0.048, 0.030, -0.010) * sunWash;
  dayCol = mix(dayCol, dayCol * BAMBOO_SHADE * 1.24, bambooShadow * 0.16);
  dayCol += vec3(0.05, 0.032, 0.008) * dDay * sunWash;

  vec3 col = mix(nightCol, dayCol, uDayMix);
  // 极轻微纸膜颗粒防色带
  col += (h21(gl_FragCoord.xy + fract(t * 4.0) * 73.0) - 0.5) * 0.009;
  o = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export interface AmbientLightCanvasProps {
  theme: GoThemeMode;
}

export const AmbientLightCanvas: React.FC<AmbientLightCanvasProps> = ({ theme }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const targetDayMixRef = useRef<number>(theme === 'day' ? 1 : 0);
  targetDayMixRef.current = theme === 'day' ? 1 : 0;
  const [fallbackCss, setFallbackCss] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'low-power',
      });
    } catch {
      gl = null;
    }

    if (!gl) {
      setFallbackCss(true);
      return;
    }

    const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    const prog = gl.createProgram();
    if (!vert || !frag || !prog) {
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
      if (prog) gl.deleteProgram(prog);
      setFallbackCss(true);
      return;
    }

    gl.attachShader(prog, vert);
    gl.attachShader(prog, frag);
    gl.bindAttribLocation(prog, 0, 'p');
    gl.linkProgram(prog);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      setFallbackCss(true);
      return;
    }

    // biome-ignore lint/correctness/useHookAtTopLevel: WebGL API method, not a React hook
    gl.useProgram(prog);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'uRes');
    const uScale = gl.getUniformLocation(prog, 'uScale');
    const uTime = gl.getUniformLocation(prog, 'uTime');
    const uDayMix = gl.getUniformLocation(prog, 'uDayMix');
    const uMouse = gl.getUniformLocation(prog, 'uMouse');

    let scale = 1;
    let curDayMix = targetDayMixRef.current;
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const mouse = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.45, tx: window.innerWidth * 0.5, ty: window.innerHeight * 0.45 };

    const resize = () => {
      scale = Math.min(Math.max((window.devicePixelRatio || 1) * 0.55, 0.55), 1.1);
      canvas.width = Math.max(1, Math.round(window.innerWidth * scale));
      canvas.height = Math.max(1, Math.round(window.innerHeight * scale));
      gl?.viewport(0, 0, canvas.width, canvas.height);
    };

    const t0 = performance.now();
    const draw = (now: number) => {
      if (!gl) return;
      mouse.x += (mouse.tx - mouse.x) * 0.06;
      mouse.y += (mouse.ty - mouse.y) * 0.06;
      curDayMix += (targetDayMixRef.current - curDayMix) * (still ? 1 : 0.09);

      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uScale, scale);
      gl.uniform1f(uTime, 12 + (still ? 0 : (now - t0) / 1000));
      gl.uniform1f(uDayMix, curDayMix);
      gl.uniform2f(uMouse, mouse.x, mouse.y);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      mouse.tx = e.clientX;
      mouse.ty = e.clientY;
    };

    const onResize = () => {
      resize();
      draw(performance.now());
    };

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setFallbackCss(true);
    };

    resize();
    draw(performance.now());
    window.addEventListener('resize', onResize);
    canvas.addEventListener('webglcontextlost', onContextLost);

    let rafId = 0;
    let lastDraw = 0;
    let observer: MutationObserver | null = null;

    if (still) {
      observer = new MutationObserver(() => {
        curDayMix = document.documentElement.dataset.theme === 'day' ? 1 : 0;
        draw(performance.now());
      });
      observer.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme'],
      });
    } else {
      window.addEventListener('pointermove', onPointerMove, { passive: true });
      const loop = (now: number) => {
        if (!document.hidden && now - lastDraw >= 36) {
          lastDraw = now;
          draw(now);
        }
        rafId = window.requestAnimationFrame(loop);
      };
      rafId = window.requestAnimationFrame(loop);
    }

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (observer) observer.disconnect();
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      if (buffer) gl?.deleteBuffer(buffer);
      gl?.deleteProgram(prog);
    };
  }, []);

  return (
    <>
      {fallbackCss ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0"
          style={
            theme === 'night'
              ? {
                  background:
                    'radial-gradient(54% 48% at 50% 24%, rgba(255,158,56,0.18), transparent 70%), radial-gradient(36% 42% at 92% 16%, rgba(122,162,247,0.09), transparent 70%), linear-gradient(180deg, #060608 0%, #0e0a07 70%, #160e08 100%)',
                }
              : {
                  background:
                    'radial-gradient(62% 52% at 24% 12%, rgba(224,174,98,0.18), transparent 72%), radial-gradient(44% 38% at 88% 85%, rgba(176,144,102,0.12), transparent 70%), #f2ece0',
                }
          }
        />
      ) : (
        <canvas
          ref={canvasRef}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0 h-full w-full"
        />
      )}
      <div aria-hidden="true" className="go-vr-vignette pointer-events-none fixed inset-0 z-0" />
    </>
  );
};
