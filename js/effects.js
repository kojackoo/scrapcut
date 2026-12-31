/* Effects engine, shared by both editors. Each effect is a small WebGL shader.
   To add one: write a line in FX. `u` is the position (0 to 1), `a` the strength (0 to 1), `t` the time in seconds.
   S(u) reads a plain colour, T(u) reads one ready for averaging, q is one pixel on a 720p picture. */
'use strict';
SC.fx = (() => {
  const HEAD = `precision highp float; varying vec2 v; uniform sampler2D s, s2; uniform vec2 r; uniform float a, t; uniform float g[14]; uniform vec3 k;
#define q (min(r.x, r.y) / 720.0 / r)
vec4 T(vec2 u) { return texture2D(s, u); }
vec4 U(vec4 c) { return vec4(c.a > 0.0 ? c.rgb / c.a : vec3(0.0), c.a); }
vec4 S(vec2 u) { return U(T(u)); }
float L(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float H(vec2 p) { return fract(sin(dot(mod(p, 512.0), vec2(12.9898, 78.233))) * 43758.5453); }
float N(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(H(i), H(i + vec2(1, 0)), f.x), mix(H(i + vec2(0, 1)), H(i + vec2(1, 1)), f.x), f.y); }
vec2 M(vec2 u) { return abs(mod(u + 1.0, 2.0) - 1.0); }
vec2 R(vec2 d, float n) { float c = cos(n), z = sin(n); d *= r; d = vec2(c * d.x - z * d.y, z * d.x + c * d.y); return d / r; }
vec4 B(vec2 u, float n) { vec4 c = T(u); for (float i = 1.0; i < 48.0; i++) c += T(u + vec2(cos(i * 2.39996), sin(i * 2.39996)) * sqrt(i / 48.0) * n * q); return U(c / 48.0); }
float E(vec2 u) { float x = L(S(u + vec2(q.x, 0)).rgb) - L(S(u - vec2(q.x, 0)).rgb), y = L(S(u + vec2(0, q.y)).rgb) - L(S(u - vec2(0, q.y)).rgb); return length(vec2(x, y)); }
`;
  const mixed = (rgb) => `vec4 c = S(u); return vec4(mix(c.rgb, ${rgb}, a), c.a);`;
  const FX = [
    ['Colour', 'mono', 'Black and white', mixed('vec3(L(c.rgb))')],
    ['Colour', 'noir', 'Noir', mixed('vec3(smoothstep(0.15, 0.85, L(c.rgb)))')],
    ['Colour', 'sepia', 'Sepia', mixed('L(c.rgb) * vec3(1.12, 0.93, 0.7)')],
    ['Colour', 'vivid', 'Vivid', mixed('(vec3(L(c.rgb)) + (c.rgb - L(c.rgb)) * 1.9 - 0.5) * 1.15 + 0.5')],
    ['Colour', 'golden', 'Golden hour', mixed('c.rgb * vec3(1.18, 1.0, 0.74) + vec3(0.05, 0.02, 0.0)')],
    ['Colour', 'frost', 'Frost', mixed('c.rgb * vec3(0.82, 0.98, 1.18) + vec3(0.0, 0.02, 0.06)')],
    ['Colour', 'cinema', 'Teal and orange', mixed('c.rgb + mix(vec3(-0.12, 0.03, 0.12), vec3(0.14, 0.02, -0.12), smoothstep(0.2, 0.8, L(c.rgb)))')],
    ['Colour', 'faded', 'Faded film', mixed('(vec3(L(c.rgb)) + (c.rgb - L(c.rgb)) * 0.65) * 0.78 + vec3(0.13, 0.12, 0.15)')],
    ['Colour', 'neon', 'Neon night', mixed('mix(vec3(0.05, 0.0, 0.25), vec3(0.2, 1.0, 1.0), L(c.rgb)) + vec3(0.7, 0.0, 0.4) * smoothstep(0.3, 0.6, c.r) * (1.0 - L(c.rgb))')],
    ['Colour', 'invert', 'Negative', mixed('1.0 - c.rgb')],
    ['Colour', 'poster', 'Poster', mixed('floor(c.rgb * 4.0 + 0.5) / 4.0')],
    ['Colour', 'stencil', 'Stencil', mixed('vec3(step(0.5, L(c.rgb)))')],
    ['Colour', 'night', 'Night vision', mixed('(L(c.rgb) * 1.3 + 0.08 * H(u * 700.0 + t)) * vec3(0.2, 1.0, 0.3)')],
    ['Colour', 'thermal', 'Heat map', mixed('clamp(vec3(L(c.rgb) * 3.0 - 1.0, 1.4 - abs(L(c.rgb) - 0.6) * 4.0, 1.2 - abs(L(c.rgb) - 0.2) * 5.0), 0.0, 1.0)')],

    ['Blur and light', 'blur', 'Blur', 'return B(u, a * 40.0);'],
    ['Blur and light', 'motion', 'Motion blur', 'vec4 c = vec4(0.0); for (float i = -12.0; i <= 12.0; i++) c += T(u + vec2(i * a * 6.0, 0.0) * q); return U(c / 25.0);'],
    ['Blur and light', 'zoomblur', 'Zoom blur', 'vec4 c = vec4(0.0); for (float i = 0.0; i < 28.0; i++) c += T(mix(u, vec2(0.5), i / 28.0 * a * 0.35)); return U(c / 28.0);'],
    ['Blur and light', 'spinblur', 'Spin blur', 'vec4 c = vec4(0.0); for (float i = -12.0; i <= 12.0; i++) c += T(0.5 + R(u - 0.5, i / 12.0 * a * 0.25)); return U(c / 25.0);'],
    ['Blur and light', 'tilt', 'Miniature', 'return B(u, smoothstep(0.08, 0.45, abs(u.y - 0.5)) * a * 40.0);'],
    ['Blur and light', 'focus', 'Soft edges', 'return B(u, smoothstep(0.2, 0.7, length(u - 0.5)) * a * 50.0);'],
    ['Blur and light', 'glow', 'Dreamy glow', 'vec4 c = S(u), b = B(u, 36.0); return vec4(mix(c.rgb, 1.0 - (1.0 - c.rgb) * (1.0 - b.rgb * b.rgb), a), c.a);'],
    ['Blur and light', 'leak', 'Light leak', 'vec4 c = S(u); float l = smoothstep(0.35, 1.0, N(vec2(u.x * 1.6 + t * 0.25, u.y * 0.8 - t * 0.1)) + (u.x - 0.5) * 0.5); return vec4(1.0 - (1.0 - c.rgb) * (1.0 - l * a * vec3(1.0, 0.45, 0.15)), c.a);'],
    ['Blur and light', 'vignette', 'Dark corners', 'vec4 c = S(u); return vec4(c.rgb * (1.0 - a * smoothstep(0.25, 0.8, length(u - 0.5))), c.a);'],
    ['Blur and light', 'sharp', 'Sharpen', 'vec4 c = S(u); return vec4(c.rgb + (c.rgb - B(u, max(3.0, 2160.0 / min(r.x, r.y))).rgb) * a * 4.0, c.a);'],

    ['Retro', 'grain', 'Film grain', 'vec4 c = S(u); return vec4(c.rgb + (H(floor(u / q) + floor(t * 24.0) * 7.0) - 0.5) * a * 0.5, c.a);'],
    ['Retro', 'oldfilm', 'Old film', 'float f = floor(t * 14.0); vec2 w = u + vec2(0.0, (H(vec2(f, 3.0)) - 0.5) * 0.012 * a); vec4 c = S(w); vec3 o = L(c.rgb) * vec3(1.08, 0.95, 0.78) * (0.92 + 0.12 * H(vec2(f, 1.0))); o += (H(floor(u / q) + f) - 0.5) * 0.18; o += step(0.997, H(vec2(floor(u.x * 260.0), f))) * 0.35; o *= 1.0 - smoothstep(0.35, 0.8, length(u - 0.5)); return vec4(mix(c.rgb, o, a), c.a);'],
    ['Retro', 'vhs', 'VHS tape', 'float n = (N(vec2(u.y * 90.0, t * 9.0)) - 0.5) * 0.012 * a + step(0.985, N(vec2(u.y * 9.0, t * 2.0))) * 0.05 * a; vec2 w = u + vec2(n, 0.0); vec4 c = S(w); vec3 o = vec3(S(w + vec2(5.0 * a, 0.0) * q).r, c.g, S(w - vec2(6.0 * a, 0.0) * q).b); o += (H(floor(u / q / 2.0) + floor(t * 30.0)) - 0.5) * 0.14 * a; o *= 1.0 - 0.18 * a * step(0.5, fract(u.y / q.y / 4.0)); return vec4(o, c.a);'],
    ['Retro', 'crt', 'Old TV', 'vec2 d = u - 0.5; vec2 w = 0.5 + d * (1.0 + a * 0.35 * dot(d, d)); vec4 c = S(w); vec3 o = c.rgb * (1.0 - a * 0.45 * (0.5 + 0.5 * sin(w.y / q.y * 1.6))); float m = mod(floor(u.x / q.x), 3.0); o *= mix(vec3(1.0), vec3(m < 0.5 ? 1.3 : 0.85, abs(m - 1.0) < 0.5 ? 1.3 : 0.85, m > 1.5 ? 1.3 : 0.85), a); return vec4(o * step(abs(w.x - 0.5), 0.5) * step(abs(w.y - 0.5), 0.5), c.a);'],
    ['Retro', 'rgb', 'Colour split', 'vec2 d = vec2(16.0 * a, 4.0 * a) * q; vec4 c = S(u); return vec4(S(u + d).r, c.g, S(u - d).b, c.a);'],
    ['Retro', 'glitch', 'Glitch', 'float f = floor(t * 9.0), b = floor(u.y * 18.0), on = step(1.0 - 0.55 * a, H(vec2(b, f))); vec2 w = u + vec2((H(vec2(b, f + 9.0)) - 0.5) * 0.22 * on * a, 0.0), d = vec2(12.0 * a * (0.4 + on), 0.0) * q; vec4 c = S(w); return vec4(S(w + d).r, c.g, S(w - d).b, c.a);'],
    ['Retro', 'pixel', 'Pixels', 'vec2 z = (2.0 + a * 46.0) * q; return S((floor(u / z) + 0.5) * z);'],
    ['Retro', 'halftone', 'Comic dots', 'vec4 c = S(u); vec2 z = R(u, 0.6) / q / (5.0 + a * 9.0); float d = length(fract(z) - 0.5), l = L(S(u).rgb); return vec4(mix(c.rgb, vec3(smoothstep(0.0, 0.12, d - (1.0 - l) * 0.68)), min(1.0, a * 1.6)), c.a);'],

    ['Bend', 'fisheye', 'Fisheye', 'vec2 d = (u - 0.5) * 2.0; float l = length(d); return S(0.5 + d * 0.5 * mix(1.0, 0.45 + 0.55 * l * l * 0.7, a));'],
    ['Bend', 'pinch', 'Pinch', 'vec2 d = u - 0.5; float l = length(d); return S(M(0.5 + d * (1.0 + a * 1.4 * smoothstep(0.6, 0.0, l))));'],
    ['Bend', 'swirl', 'Swirl', 'vec2 d = u - 0.5; return S(M(0.5 + R(d, a * 5.0 * smoothstep(0.6, 0.0, length(d)))));'],
    ['Bend', 'wave', 'Waves', 'return S(M(u + vec2(sin(u.y * 22.0 + t * 4.0), cos(u.x * 18.0 + t * 3.0)) * 0.025 * a));'],
    ['Bend', 'ripple', 'Water drop', 'vec2 d = u - 0.5; float l = length(d * r / min(r.x, r.y)); return S(M(u + d / max(l, 0.001) * sin(l * 50.0 - t * 7.0) * 0.02 * a));'],
    ['Bend', 'mirror', 'Mirror', 'vec4 c = S(u), m = S(vec2(0.5 - abs(u.x - 0.5), u.y)); return mix(c, m, a);'],
    ['Bend', 'kaleido', 'Kaleidoscope', 'vec2 d = (u - 0.5) * r / min(r.x, r.y); float n = atan(d.y, d.x) + t * 0.15, z = 1.0472; n = abs(mod(n, z) - z * 0.5); return mix(S(u), S(M(0.5 + vec2(cos(n), sin(n)) * length(d))), a);'],
    ['Bend', 'tiles', 'Many copies', 'float n = 1.0 + floor(a * 4.0 + 0.5); return S(fract(u * n));'],

    ['Movement', 'shake', 'Shake', 'vec2 o = vec2(N(vec2(t * 14.0, 1.0)), N(vec2(t * 14.0, 9.0))) - 0.5; return S((u - 0.5) * (1.0 - 0.09 * a) + 0.5 + o * 0.085 * a);'],
    ['Movement', 'beat', 'Heartbeat', 'float b = pow(abs(sin(t * 3.1416)), 8.0); return S((u - 0.5) / (1.0 + 0.3 * a * b) + 0.5);'],
    ['Movement', 'sway', 'Sway', 'return S(0.5 + R(u - 0.5, sin(t * 2.0) * 0.09 * a) * (1.0 - 0.2 * a));'],
    ['Movement', 'flash', 'Flash', 'vec4 c = S(u); return vec4(mix(c.rgb, vec3(1.0), a * pow(max(0.0, 1.0 - fract(t * 1.5)), 5.0)), c.a);'],
    ['Movement', 'pulse', 'Colour pulse', 'float b = pow(abs(sin(t * 3.1416)), 4.0); vec2 d = (u - 0.5) * 0.08 * a * b; vec4 c = S(u); return vec4(S(u - d).r, c.g, S(u + d).b, c.a);'],
    ['Movement', 'ghost', 'Ghost', 'vec2 o = vec2(sin(t * 2.0), cos(t * 1.6)) * 0.05 * a; vec4 c = S(u); return vec4(mix(c.rgb, max(S(u + o).rgb, S(u - o).rgb), 0.6 * a), c.a);'],
    ['Movement', 'snow', 'Snow', 'vec4 c = S(u); float o = 0.0; for (float i = 1.0; i < 5.0; i++) { vec2 z = u * r / min(r.x, r.y) * (5.0 + i * 5.0); z.y += t * (2.2 + i * 0.6); z.x += sin(t + i * 3.0 + z.y * 0.4) * 0.4; vec2 f = fract(z) - 0.5, d = floor(z) + i * 31.0; o += smoothstep(0.13, 0.03, length(f - (vec2(H(d), H(d + 7.0)) - 0.5) * 0.6)) * step(0.45, H(d + 3.0)); } return vec4(mix(c.rgb, vec3(1.0), min(1.0, o) * a), c.a);'],
    ['Movement', 'rain', 'Rain', 'vec4 c = S(u); vec2 z = vec2((u.x + u.y * 0.08) * 130.0, u.y * 2.2 + t * 5.0); float h = H(vec2(floor(z.x), 5.0)), y = fract(z.y * (0.7 + 0.6 * h) + h * 9.0); return vec4(c.rgb * (1.0 - 0.2 * a) + step(0.6, h) * smoothstep(0.82, 1.0, y) * a * 0.45, c.a);'],

    ['Art', 'sketch', 'Pencil sketch', 'vec4 c = S(u); return vec4(mix(c.rgb, vec3(1.0 - smoothstep(0.02, 0.35, E(u) * 2.0)), a), c.a);'],
    ['Art', 'chalk', 'Chalkboard', 'vec4 c = S(u); return vec4(mix(c.rgb, vec3(0.08) + smoothstep(0.03, 0.35, E(u) * 2.0) * (0.75 + 0.25 * H(floor(u / q))), a), c.a);'],
    ['Art', 'cartoon', 'Cartoon', 'vec4 c = B(u, 3.0); vec3 o = floor(c.rgb * 5.0 + 0.5) / 5.0; o = vec3(L(o)) + (o - L(o)) * 1.4; return vec4(mix(S(u).rgb, o * (1.0 - smoothstep(0.12, 0.3, E(u))), a), c.a);'],
    ['Art', 'oil', 'Oil paint', `vec4 best = S(u); float low = 9.0; for (float j = 0.0; j < 4.0; j++) { vec2 e = vec2(mod(j, 2.0) * 2.0 - 1.0, floor(j / 2.0) * 2.0 - 1.0); vec3 m = vec3(0.0), z = vec3(0.0); for (float x = 0.0; x < 4.0; x++) for (float y = 0.0; y < 4.0; y++) { vec3 c = S(u + e * vec2(x, y) * q * (0.6 + a * 1.6)).rgb; m += c; z += c * c; } m /= 16.0; z = abs(z / 16.0 - m * m); float n = z.r + z.g + z.b; if (n < low) { low = n; best.rgb = m; } } return vec4(mix(S(u).rgb, best.rgb, min(1.0, a * 2.0)), best.a);`],
    ['Art', 'emboss', 'Carved', 'vec4 c = S(u); float d = L(S(u - q * 1.5).rgb) - L(S(u + q * 1.5).rgb); return vec4(mix(c.rgb, vec3(0.5 + d * 2.0), a), c.a);'],
    ['Art', 'edges', 'Neon edges', 'vec4 c = S(u); return vec4(mix(c.rgb, c.rgb * 0.12 + E(u) * 3.0 * (0.4 + 1.2 * c.rgb), a), c.a);'],
  ];
  const HIDDEN = {
    grade: `vec4 c = S(u); vec3 o = c.rgb;
      if (g[12] > 0.0) o += (o - B(u, max(3.0, 2160.0 / min(r.x, r.y))).rgb) * g[12] * 4.0;
      o = (o - g[10] * 0.25) / max(0.05, 1.0 - g[11] * 0.25 - g[10] * 0.25); o *= pow(2.0, g[4] * 2.0);
      float l = clamp(L(o), 0.0, 1.0); o += g[5] * 0.4 * smoothstep(0.4, 1.0, l) + g[6] * 0.4 * smoothstep(0.6, 0.0, l) * smoothstep(-0.05, 0.2, l);
      o = (o - 0.5) * (1.0 + g[1]) + 0.5 + g[0] * 0.47; o += vec3(g[3], 0.0, -g[3]) * 0.235 + vec3(g[7], -g[7], g[7]) * 0.15;
      float n = g[8] * 3.14159, z = cos(n), w = sin(n); vec3 e = vec3(0.57735); o = o * z + cross(e, o) * w + e * dot(e, o) * (1.0 - z);
      l = L(o); float m = max(o.r, max(o.g, o.b)) - min(o.r, min(o.g, o.b)); o = l + (o - l) * (1.0 + g[2]) * (1.0 + g[9] * (1.0 - clamp(m, 0.0, 1.0)));
      o *= 1.0 - g[13] * smoothstep(0.25, 0.8, length(u - 0.5)); return vec4(o, c.a);`,
    key: `vec4 c = S(u); vec2 x = vec2(c.r - L(c.rgb), c.b - L(c.rgb)), y = vec2(k.r - L(k), k.b - L(k)); float d = smoothstep(a * 0.5, a * 0.5 + 0.08, distance(x, y));
      if (k.g > k.r && k.g > k.b) c.g = min(c.g, max(c.r, c.b) + d * 0.3); return vec4(c.rgb, c.a * d);`,
    lighten: 'vec4 c = S(u); return vec4(1.0 - pow(1.0 - c.rgb, vec3(1.0 + a)), c.a);',
    darken: 'vec4 c = S(u); return vec4(pow(c.rgb, vec3(1.0 + a)), c.a);',
    richer: 'vec4 c = S(u); float l = L(c.rgb); return vec4(l + (c.rgb - l) * (1.0 + a * 1.5), c.a);',
    redeye: 'vec4 c = S(u); float o = max(c.g, c.b), m = smoothstep(1.3, 1.8, c.r / max(o, 0.02)); return vec4(mix(c.r, o, m), c.gb, c.a);',
  };
  /* Transitions: A(u) is the clip going out, Z(u) the clip coming in, `a` runs from 0 to 1. */
  const slide = (x, y) => `vec2 w = u + vec2(${x}, ${y}) * a; return w.x < 0.0 || w.x > 1.0 || w.y < 0.0 || w.y > 1.0 ? Z(fract(w)) : A(w);`;
  const CUTS = [
    ['dissolve', 'Dissolve', 'return mix(A(u), Z(u), a);'], ['black', 'Through black', 'return a < 0.5 ? A(u) * vec4(vec3(1.0 - a * 2.0), 1.0) : Z(u) * vec4(vec3(a * 2.0 - 1.0), 1.0);'], ['white', 'Through white', 'return mix(a < 0.5 ? A(u) : Z(u), vec4(1.0), 1.0 - abs(a * 2.0 - 1.0));'],
    ['left', 'Push left', slide('1.0', '0.0')], ['right', 'Push right', slide('-1.0', '0.0')], ['up', 'Push up', slide('0.0', '-1.0')], ['down', 'Push down', slide('0.0', '1.0')],
    ['wipe', 'Wipe', 'return mix(A(u), Z(u), smoothstep(-0.02, 0.02, a * 1.04 - 0.02 - u.x));'], ['wipeup', 'Wipe up', 'return mix(A(u), Z(u), smoothstep(-0.02, 0.02, a * 1.04 - 0.02 - u.y));'], ['corner', 'Corner wipe', 'return mix(A(u), Z(u), smoothstep(-0.02, 0.02, a * 1.04 - 0.02 - (u.x + 1.0 - u.y) * 0.5));'],
    ['circle', 'Circle', 'return mix(A(u), Z(u), smoothstep(-0.01, 0.01, a * 1.05 - 0.01 - length((u - 0.5) * r / length(r)) * 2.0));'], ['clock', 'Clock', 'vec2 d = u - 0.5; float n = fract(atan(d.x, d.y) / 6.28318 + 1.0); return mix(A(u), Z(u), step(n, a));'], ['doors', 'Doors', 'float d = abs(u.x - 0.5); return d < a * 0.5 ? Z(u) : A(vec2(u.x + (u.x < 0.5 ? a : -a) * 0.5, u.y));'], ['blinds', 'Blinds', 'return mix(A(u), Z(u), step(fract(u.y * 8.0), a));'],
    ['zoom', 'Zoom in', 'return mix(A((u - 0.5) / (1.0 + a * 1.5) + 0.5), Z((u - 0.5) * (0.4 + 0.6 * a) + 0.5), smoothstep(0.35, 0.65, a));'], ['spin', 'Spin', 'float e = 1.0 - abs(a * 2.0 - 1.0); vec2 w = M(0.5 + R(u - 0.5, (a < 0.5 ? a : a - 1.0) * 3.0) * (1.0 + e * 0.4)); return a < 0.5 ? A(w) : Z(w);'],
    ['pixels', 'Pixels', 'float e = 1.0 - abs(a * 2.0 - 1.0); vec2 z = (1.0 + e * 70.0) * q, w = (floor(u / z) + 0.5) * z; return a < 0.5 ? A(w) : Z(w);'], ['whip', 'Whip pan', 'float e = 1.0 - abs(a * 2.0 - 1.0); vec4 c = vec4(0.0); for (float i = 0.0; i < 16.0; i++) { vec2 w = M(u + vec2(a * a * (3.0 - 2.0 * a) * 2.0 + (i / 16.0 - 0.5) * e * 0.35, 0.0)); c += a < 0.5 ? A(w) : Z(w); } return c / 16.0;'],
    ['glitch', 'Glitch', 'float e = 1.0 - abs(a * 2.0 - 1.0), b = floor(u.y * 20.0), f = floor(a * 12.0); vec2 w = u + vec2((H(vec2(b, f)) - 0.5) * 0.4 * e, 0.0), d = vec2(0.03 * e, 0.0); vec4 c = a < 0.5 ? A(w) : Z(w), x = a < 0.5 ? A(w + d) : Z(w + d); return vec4(x.r, c.g, c.b, 1.0);'], ['melt', 'Melt', 'return mix(A(u), Z(u), smoothstep(-0.08, 0.08, a * 1.16 - 0.08 - N(u * 7.0)));'],
  ];

  /* [id, label, simple?] The order matches g[] in the grade shader. */
  const ADJUST = [['brightness', 'Brightness', true], ['contrast', 'Contrast', true], ['colour', 'Colour', true], ['warmth', 'Warmth', true], ['exposure', 'Exposure'], ['highlights', 'Highlights'], ['shadows', 'Shadows'], ['tint', 'Tint'], ['hue', 'Hue'], ['vibrance', 'Vibrance'], ['blacks', 'Black level'], ['whites', 'White level'], ['sharpen', 'Sharpen'], ['corners', 'Dark corners']];
  const POSITIVE = ['blacks', 'whites', 'sharpen', 'corners'];

  let gl = null, canvas, max = 4096, input, second, pair = [], quad;
  const programs = new Map();
  function start() {
    canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('This browser has graphics acceleration turned off, so effects cannot run');
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; programs.clear(); pair = []; });
    max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), 8192);
    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    input = texture(); second = texture();
  }
  function texture() {
    const x = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, x);
    for (const [k, v] of [['MIN_FILTER', 'LINEAR'], ['MAG_FILTER', 'LINEAR'], ['WRAP_S', 'CLAMP_TO_EDGE'], ['WRAP_T', 'CLAMP_TO_EDGE']]) gl.texParameteri(gl.TEXTURE_2D, gl['TEXTURE_' + k], gl[v]);
    return x;
  }
  function program(id, body, cut) {
    if (programs.has(id)) return programs.get(id);
    const p = gl.createProgram();
    const extra = cut ? 'vec4 A(vec2 u) { return texture2D(s, u); } vec4 Z(vec2 u) { return texture2D(s2, u); }\n' : '';
    const end = cut ? 'void main() { gl_FragColor = fx(v); }' : 'void main() { vec4 c = clamp(fx(v), 0.0, 1.0); gl_FragColor = vec4(c.rgb * c.a, c.a); }';
    for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 v; void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }'], [gl.FRAGMENT_SHADER, HEAD + extra + 'vec4 fx(vec2 u) { ' + body + ' }\n' + end]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(`Effect ${id}: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.bindAttribLocation(p, 0, 'p'); gl.linkProgram(p);
    const o = { p, at: {} }; for (const n of ['s', 's2', 'r', 'a', 't', 'g[0]', 'k']) o.at[n] = gl.getUniformLocation(p, n);
    programs.set(id, o); return o;
  }
  function targets(w, h) {
    if (canvas.width === w && canvas.height === h && pair.length) return;
    canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h);
    pair.forEach((x) => { gl.deleteTexture(x.tex); gl.deleteFramebuffer(x.fb); });
    pair = [0, 1].map(() => { const tex = texture(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0); return { tex, fb }; });
  }
  const upload = (tex, src) => { gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); };
  function pass(o, tex, fb, { amount = 1, time = 0, grade, key }) {
    gl.useProgram(o.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.uniform1i(o.at.s, 0); gl.uniform2f(o.at.r, canvas.width, canvas.height); gl.uniform1f(o.at.a, amount); gl.uniform1f(o.at.t, time);
    if (grade) gl.uniform1fv(o.at['g[0]'], grade); if (key) gl.uniform3fv(o.at.k, key);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  const bodies = new Map([...FX.map((f) => [f[1], f[3]]), ...Object.entries(HIDDEN)]);
  const graded = (adj) => !!adj && ADJUST.some(([id]) => adj[id]);

  /* Runs a list of steps over a canvas. The result is a shared canvas: draw it before calling again. */
  function apply(src, steps, time = 0) {
    if (!steps.length) return src;
    if (!gl) start();
    if (Math.max(src.width, src.height) > max) { const s = max / Math.max(src.width, src.height), c = SC.canvas(src.width * s, src.height * s); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); src = c; }
    targets(src.width, src.height); gl.activeTexture(gl.TEXTURE0); upload(input, src);
    let tex = input;
    steps.forEach((s, i) => { const out = i === steps.length - 1 ? null : pair[i % 2]; pass(program(s.id, bodies.get(s.id)), tex, out && out.fb, { ...s, time }); tex = out?.tex; });
    return canvas;
  }
  function steps({ adjust, fx, key }) {
    const list = [];
    if (key?.on) { const n = parseInt(key.colour.slice(1), 16); list.push({ id: 'key', amount: key.reach / 100, key: [(n >> 16) / 255, (n >> 8 & 255) / 255, (n & 255) / 255] }); }
    if (graded(adjust)) list.push({ id: 'grade', grade: ADJUST.map(([id]) => (adjust[id] || 0) / 100) });
    for (const f of fx || []) if (bodies.has(f.id) && f.amount > 0) list.push({ id: f.id, amount: f.amount / 100 });
    return list;
  }
  function transition(id, from, to, amount) {
    const c = CUTS.find((x) => x[0] === id); if (!c) return to;
    if (!gl) start();
    targets(to.width, to.height);
    gl.activeTexture(gl.TEXTURE1); upload(second, to); gl.activeTexture(gl.TEXTURE0); upload(input, from);
    const o = program('cut-' + id, c[2], true); gl.useProgram(o.p); gl.uniform1i(o.at.s2, 1);
    pass(o, input, null, { amount });
    return canvas;
  }

  /* ---- shared panels ---- */
  const { h } = SC;
  function adjustPanel(target, { change, update, redraw }) {
    const LOOKS = { Original: {}, Vivid: { brightness: 4, contrast: 18, colour: 40 }, Warm: { brightness: 4, contrast: 6, colour: 10, warmth: 30 }, Cool: { contrast: 8, warmth: -30 }, 'Black and white': { contrast: 15, colour: -100 }, Faded: { brightness: 14, contrast: -25, colour: -25, warmth: 8 } };
    const adj = target.adjust || {}, same = (l) => ADJUST.every(([k]) => (l[k] || 0) === (adj[k] || 0));
    const row = ([k, n]) => SC.slider(n, { min: POSITIVE.includes(k) ? 0 : -100, max: 100, value: adj[k] || 0, onstart: change, oninput: (v) => { target.adjust = { ...target.adjust, [k]: v }; update(); } });
    return [h('div', { class: 'pair' }, ...Object.entries(LOOKS).map(([n, l]) => SC.button(n, () => { change(); target.adjust = { ...l }; redraw(); }, { 'aria-pressed': String(same(l)) }))),
      ...ADJUST.filter((x) => x[2]).map(row), h('details', { class: 'more', open: ADJUST.some((x) => !x[2] && adj[x[0]]) }, h('summary', {}, 'More sliders'), ...ADJUST.filter((x) => !x[2]).map(row))];
  }
  let group = 'Colour';
  /* A grid of effects, each shown on the user's own picture. */
  function effectsPanel(target, source, { change, update, redraw }) {
    const list = target.fx || [], small = SC.canvas(120, 80), s = Math.max(120 / source.width, 80 / source.height);
    small.getContext('2d').drawImage(source, (120 - source.width * s) / 2, (80 - source.height * s) / 2, source.width * s, source.height * s);
    const tiles = FX.filter((f) => f[0] === group).map(([, id, name]) => {
      const on = list.some((f) => f.id === id), pic = SC.canvas(120, 80); pic.setAttribute('aria-hidden', 'true');
      pic.getContext('2d').drawImage(apply(small, [{ id, amount: 0.7 }], 0.68), 0, 0);
      return h('button', { type: 'button', class: 'tile', 'data-fx': id, 'aria-pressed': String(on), onclick: () => { change(); target.fx = on ? list.filter((f) => f.id !== id) : [...list, { id, amount: 70 }]; redraw(); } }, pic, name);
    });
    return [...list.map((f) => h('div', { class: 'used' }, SC.slider(FX.find((x) => x[1] === f.id)[2], { min: 0, max: 100, value: f.amount, unit: '%', onstart: change, oninput: (v) => { target.fx = target.fx.map((x) => (x.id === f.id ? { ...x, amount: v } : x)); update(); } }), SC.button('Remove', () => { change(); target.fx = target.fx.filter((x) => x.id !== f.id); redraw(); }, { class: 'btn btn--quiet', 'aria-label': 'Remove effect' }))),
      SC.select('Kind', [...new Set(FX.map((f) => f[0]))].map((g) => [g, g]), group, (v) => { group = v; redraw(); }), h('div', { class: 'tiles' }, ...tiles)];
  }
  return { apply, steps, transition, adjustPanel, effectsPanel, FX, CUTS, graded };
})();
