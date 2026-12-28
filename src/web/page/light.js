"use strict";
// Everything the page draws with the graphics card: the shaders, and the few lines that load them. WebGL2, no library.
// `core.js` puts them together. A shader here knows nothing about poker; its uniforms say what it needs.
//   SKY    a full screen: night, slow light above a horizon, dark water that mirrors it. Uniforms: size, time, level (the
//          horizon, 0 bottom to 1 top), aside (how far right the middle is), pulse (0 to 1, light that spreads from the middle), tone (its colour).
//   DUST   round points of light in space. Attributes: place, tone, shine (0 to 1), size. Uniforms: view, eye, scale, water.
//   WIRE   thin lines in space. Attributes: place, tone, shine. Uniforms: view, water.
// `water` 1 draws the mirror image: turned over at the horizon, dimmer and moved by the waves.

const Light = (() => {
  const SHADERS = {
    sky: {
      vertex: `#version 300 es
  in vec2 place; out vec2 at;
  void main() { at = place * .5 + .5; gl_Position = vec4(place, 0., 1.); }`,
      fragment: `#version 300 es
  precision highp float;
  in vec2 at; out vec4 colour;
  uniform vec2 size; uniform float time, level, pulse, aside; uniform vec3 tone;
  float random(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(random(i), random(i + vec2(1, 0)), f.x), mix(random(i + vec2(0, 1)), random(i + vec2(1, 1)), f.x), f.y);
  }
  float clouds(vec2 p) { return noise(p) * .55 + noise(p * 2.1 + 7.) * .3 + noise(p * 4.3 + 19.) * .15; }
  // The night above the horizon at height h, 0 at the water.
  vec3 night(vec2 p, float h) {
    vec3 c = mix(vec3(.030, .055, .085), vec3(.012, .018, .032), smoothstep(0., .8, h));
    float curtain = clouds(vec2(p.x * 2.2 + time * .012, h * 1.4 - time * .008));
    float band = smoothstep(.42, .85, curtain) * smoothstep(.02, .3, h) * smoothstep(1., .35, h);
    c += band * mix(vec3(.02, .15, .19), vec3(.10, .06, .22), noise(vec2(p.x * 1.6 - time * .01, 3.)));
    return c;
  }
  void main() {
    float wide = size.x / size.y;
    vec2 p = vec2((at.x - .5 - aside * .5) * wide, at.y);
    vec3 c;
    float up = at.y - level;
    vec2 middle = vec2(p.x, abs(up) - .30);
    float c_haze = exp(-dot(middle, middle) * 5.5);
    if (up > 0.) c = night(p, up / (1. - level)) + c_haze * vec3(.02, .085, .12);
    else {
      float deep = -up / level, far = 1. / (deep + .06);
      float wave = noise(vec2(p.x * far * 2.2, far * 3. + time * .35)) - .5;
      c = night(p + vec2(wave * .05, 0.), clamp(deep * .8 + wave * .12, 0., 1.)) * .55;
      c += c_haze * vec3(.015, .07, .10) * (.6 + wave);
      c += smoothstep(.34, .5, wave) * exp(-deep * 3.) * vec3(.05, .12, .16);
    }
    c += exp(-abs(up) * 190.) * vec3(.10, .28, .34) * (.35 + .65 * exp(-p.x * p.x * 2.));
    float ring = abs(length(vec2(p.x, up * 2.2)) - pulse * 1.6);
    c += tone * smoothstep(.05, 0., ring) * (1. - pulse) * .22 * step(.001, pulse);
    // A little grain, or the dark steps in bands.
    c += (random(at * size + fract(time)) - .5) * .012;
    colour = vec4(c, 1.);
  }`,
    },
    dust: {
      vertex: `#version 300 es
  in vec3 place; in vec3 tone; in float shine, size;
  uniform mat4 view; uniform float eye, scale, water, time;
  out vec4 ink;
  void main() {
    vec3 p = place;
    if (water > .5) { p.y = -2.62 - p.y; p.x += sin(p.y * 9. + time * 1.4) * .035 * (-p.y - 1.2); }
    gl_Position = view * vec4(p, 1.);
    // What is further away is smaller and dimmer.
    float near = clamp((eye + 1.6 - gl_Position.w) / 3.2, 0., 1.);
    gl_PointSize = size * scale / gl_Position.w * (1. + .5 * water);
    ink = vec4(tone, shine * mix(.22, 1., near) * (water > .5 ? .26 * smoothstep(-4.4, -1.3, p.y) : 1.));
  }`,
      fragment: `#version 300 es
  precision mediump float;
  in vec4 ink; out vec4 colour;
  void main() {
    float d = length(gl_PointCoord - .5) * 2.;
    float core = smoothstep(.42, .1, d), halo = pow(max(0., 1. - d), 2.4) * .55;
    colour = vec4(ink.rgb * (core * .5 + halo) + vec3(core * .5) * ink.a, 1.) * ink.a;
  }`,
    },
    wire: {
      vertex: `#version 300 es
  in vec3 place; in vec3 tone; in float shine;
  uniform mat4 view; uniform float water, time;
  out vec4 ink;
  void main() {
    vec3 p = place;
    if (water > .5) { p.y = -2.62 - p.y; p.x += sin(p.y * 9. + time * 1.4) * .035 * (-p.y - 1.2); }
    gl_Position = view * vec4(p, 1.);
    ink = vec4(tone, shine * (water > .5 ? .2 : 1.));
  }`,
      fragment: `#version 300 es
  precision mediump float;
  in vec4 ink; out vec4 colour;
  void main() { colour = vec4(ink.rgb * ink.a, ink.a); }`,
    },
  };

  // A compiled shader with its places for values, or null when the card refuses it.
  function shader(gl, { vertex, fragment }) {
    const made = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const part = gl.createShader(kind);
      gl.shaderSource(part, text);
      gl.compileShader(part);
      gl.attachShader(made, part);
    }
    gl.linkProgram(made);
    if (!gl.getProgramParameter(made, gl.LINK_STATUS)) { if (!gl.isContextLost()) console.warn("shader:", gl.getProgramInfoLog(made)); return null; }
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(made, i); at[name] = gl.getUniformLocation(made, name); }
    return { made, at };
  }

  // Numbers for a shader, laid out as `parts` says: [name, how many], one after the other for every point.
  function points(gl, { made }, parts, most) {
    const wide = parts.reduce((all, [, n]) => all + n, 0), data = new Float32Array(most * wide), way = gl.createVertexArray(), store = gl.createBuffer();
    gl.bindVertexArray(way);
    gl.bindBuffer(gl.ARRAY_BUFFER, store);
    gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    let from = 0;
    for (const [name, n] of parts) {
      const place = gl.getAttribLocation(made, name);
      if (place >= 0) { gl.enableVertexAttribArray(place); gl.vertexAttribPointer(place, n, gl.FLOAT, false, wide * 4, from * 4); }
      from += n;
    }
    gl.bindVertexArray(null);
    return {
      data, wide, count: 0,
      send() { gl.bindBuffer(gl.ARRAY_BUFFER, store); gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, this.count * wide); },
      draw(kind) { gl.bindVertexArray(way); gl.drawArrays(kind, 0, this.count); },
    };
  }

  // Looking at the origin from `far` away, turned by `yaw` and `pitch`, moved up by `lift` and to the right by `aside` on
  // the screen. Column by column.
  function look(yaw, pitch, far, wide, lift, aside) {
    const f = 1.9, near = .1, end = 60, cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), a = (end + near) / (near - end), b = 2 * end * near / (near - end);
    // Rotation about the upright, then tilt, then the step back, then the lens.
    const r = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy], out = new Float32Array(16);
    for (let i = 0; i < 3; i++) {
      const x = r[i * 3], y = r[i * 3 + 1], z = r[i * 3 + 2];
      out[i * 4] = f / wide * x - aside * z; out[i * 4 + 1] = f * y - lift * z; out[i * 4 + 2] = a * z; out[i * 4 + 3] = -z;
    }
    out[12] = aside * far; out[13] = lift * far; out[14] = -a * far + b; out[15] = far;
    return out;
  }
  return { SHADERS, shader, points, look };
})();
