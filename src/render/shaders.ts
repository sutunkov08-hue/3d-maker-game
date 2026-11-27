import type { BackendKind } from "../rhi/types.ts";

export const MAX_LIGHTS = 64;
export const NUM_CASCADES = 4;
export const MAX_PARTICLES = 1 << 16;

export const GLOBALS_SIZE = 496;
export const LIGHTS_SIZE = 16 + MAX_LIGHTS * 64;
export const OBJECT_SIZE = 208;

const WGSL_GLOBALS = /* wgsl */ `
struct Globals {
  viewProj : mat4x4<f32>,
  invViewProj : mat4x4<f32>,
  camPos : vec4<f32>,
  sunDir : vec4<f32>,
  sunColor : vec4<f32>,
  ambientSky : vec4<f32>,
  cascadeSplits : vec4<f32>,
  shadowMat0 : mat4x4<f32>,
  shadowMat1 : mat4x4<f32>,
  shadowMat2 : mat4x4<f32>,
  shadowMat3 : mat4x4<f32>,
  resolution : vec4<f32>,
  params : vec4<f32>,
};

struct Light {
  posType : vec4<f32>,
  colorIntensity : vec4<f32>,
  dirRange : vec4<f32>,
  coneParams : vec4<f32>,
};

struct LightUBO {
  count : vec4<f32>,
  lights : array<Light, ${MAX_LIGHTS}>,
};

struct Object {
  model : mat4x4<f32>,
  prevModel : mat4x4<f32>,
  baseColor : vec4<f32>,
  emissive : vec4<f32>,
  params : vec4<f32>,
  uvFlags : vec4<f32>,
  extra : vec4<f32>,
};
`;

const GLSL_GLOBALS = /* glsl */ `
layout(std140) uniform Globals {
  mat4 viewProj;
  mat4 invViewProj;
  vec4 camPos;
  vec4 sunDir;
  vec4 sunColor;
  vec4 ambientSky;
  vec4 cascadeSplits;
  mat4 shadowMat0;
  mat4 shadowMat1;
  mat4 shadowMat2;
  mat4 shadowMat3;
  vec4 resolution;
  vec4 params;
};

struct Light {
  vec4 posType;
  vec4 colorIntensity;
  vec4 dirRange;
  vec4 coneParams;
};

layout(std140) uniform Lights {
  vec4 lightCount;
  Light lights[${MAX_LIGHTS}];
};

layout(std140) uniform Object {
  mat4 model;
  mat4 prevModel;
  vec4 baseColor;
  vec4 emissive;
  vec4 params;
  vec4 uvFlags;
  vec4 extra;
};
`;

const GLSL_COMMON = /* glsl */ `
const float PI = 3.14159265358979;
float saturate1(float x) { return clamp(x, 0.0, 1.0); }
float distributionGGX(float NdotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float d = (NdotH * a2 - NdotH) * NdotH + 1.0;
  return a2 / max(PI * d * d, 1e-7);
}
float geometrySmith(float NdotV, float NdotL, float roughness) {
  float k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
  float gv = NdotV / (NdotV * (1.0 - k) + k);
  float gl = NdotL / (NdotL * (1.0 - k) + k);
  return gv * gl;
}
vec3 fresnelSchlick(float cosTheta, vec3 F0) {
  return F0 + (1.0 - F0) * pow(saturate1(1.0 - cosTheta), 5.0);
}
vec3 acesFilm(vec3 x) {
  float a = 2.51; float b = 0.03; float c = 2.43; float d = 0.59; float e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
}
`;

const WGSL_COMMON = /* wgsl */ `
fn saturate1(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn distributionGGX(NdotH: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let d = (NdotH * a2 - NdotH) * NdotH + 1.0;
  return a2 / max(3.14159265 * d * d, 1e-7);
}
fn geometrySmith(NdotV: f32, NdotL: f32, roughness: f32) -> f32 {
  let k = (roughness + 1.0) * (roughness + 1.0) / 8.0;
  let gv = NdotV / (NdotV * (1.0 - k) + k);
  let gl = NdotL / (NdotL * (1.0 - k) + k);
  return gv * gl;
}
fn fresnelSchlick(cosTheta: f32, F0: vec3<f32>) -> vec3<f32> {
  return F0 + (vec3<f32>(1.0) - F0) * pow(saturate1(1.0 - cosTheta), 5.0);
}
fn acesFilm(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51; let b = 0.03; let c = 2.43; let d = 0.59; let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}
`;

const WGSL_PBR = /* wgsl */ `
${WGSL_GLOBALS}
${WGSL_COMMON}

@group(0) @binding(0) var<uniform> globals : Globals;
@group(0) @binding(1) var<uniform> lightUbo : LightUBO;
@group(0) @binding(2) var shadowMap0 : texture_depth_2d;
@group(0) @binding(3) var shadowMap1 : texture_depth_2d;
@group(0) @binding(4) var shadowMap2 : texture_depth_2d;
@group(0) @binding(5) var shadowMap3 : texture_depth_2d;
@group(0) @binding(6) var shadowSampler : sampler_comparison;
@group(1) @binding(0) var<uniform> object : Object;
@group(1) @binding(1) var baseColorTex : texture_2d<f32>;
@group(1) @binding(2) var normalTex : texture_2d<f32>;
@group(1) @binding(3) var texSampler : sampler;

struct VSIn {
  @location(0) position : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) tangent : vec4<f32>,
};

struct VSOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) worldPos : vec3<f32>,
  @location(1) normal : vec3<f32>,
  @location(2) uv : vec2<f32>,
  @location(3) tangent : vec3<f32>,
  @location(4) bitangent : vec3<f32>,
  @location(5) prevClipPos : vec4<f32>,
  @location(6) cascadeDist : f32,
};

fn gerstner(p : vec3<f32>, t : f32) -> vec3<f32> {
  var pos = p;
  let amp = 0.12;
  let k1 = vec3<f32>(0.28, 0.0, 0.16);
  let k2 = vec3<f32>(-0.19, 0.0, 0.31);
  let w1 = dot(k1, p.xz) + t * 1.7;
  let w2 = dot(k2, p.xz) + t * 2.3;
  pos.y += amp * sin(w1) + amp * 0.6 * sin(w2);
  pos.x += amp * 0.5 * cos(w1);
  pos.z += amp * 0.5 * cos(w2);
  return pos;
}

@vertex
fn vs_main(input : VSIn) -> VSOut {
  var out : VSOut;
  var worldPos4 = object.model * vec4<f32>(input.position, 1.0);
  let kind = object.uvFlags.z;
  if (kind == 2.0) {
    let g = gerstner(worldPos4.xyz, globals.sunDir.w);
    worldPos4 = vec4<f32>(g, 1.0);
  }
  if (kind == 3.0 && object.extra.x > 0.0) {
    let sway = sin(globals.sunDir.w * 1.9 + worldPos4.x * 0.7 + worldPos4.z * 0.5) * 0.06;
    worldPos4.x += sway * input.uv.y * object.extra.x;
    worldPos4.z += sway * 0.6 * input.uv.y * object.extra.x;
  }
  out.worldPos = worldPos4.xyz;
  out.clipPos = globals.viewProj * worldPos4;
  out.prevClipPos = globals.viewProj * (object.prevModel * vec4<f32>(input.position, 1.0));
  let nrm = normalize((object.model * vec4<f32>(input.normal, 0.0)).xyz);
  out.normal = nrm;
  let tang = normalize((object.model * vec4<f32>(input.tangent.xyz, 0.0)).xyz);
  out.tangent = tang;
  out.bitangent = normalize(cross(nrm, tang) * input.tangent.w);
  out.uv = input.uv * object.uvFlags.xy;
  out.cascadeDist = length(worldPos4.xyz - globals.camPos.xyz);
  return out;
}

fn sampleShadow(worldPos : vec3<f32>, NdotL : f32) -> f32 {
  var cascade = 3u;
  let d = distance(worldPos, globals.camPos.xyz);
  for (var i : u32 = 0u; i < 3u; i = i + 1u) {
    if (globals.cascadeSplits[i] > d) {
      cascade = i;
      break;
    }
  }
  var shadowCoord : vec4<f32>;
  if (cascade == 0u) { shadowCoord = globals.shadowMat0 * vec4<f32>(worldPos, 1.0); }
  else if (cascade == 1u) { shadowCoord = globals.shadowMat1 * vec4<f32>(worldPos, 1.0); }
  else if (cascade == 2u) { shadowCoord = globals.shadowMat2 * vec4<f32>(worldPos, 1.0); }
  else { shadowCoord = globals.shadowMat3 * vec4<f32>(worldPos, 1.0); }
  if (shadowCoord.w <= 0.0) { return 1.0; }
  let uv = shadowCoord.xy / shadowCoord.w;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return 1.0; }
  let depth = shadowCoord.z / shadowCoord.w;
  let texel = 1.5 / globals.params.x;
  var sum = 0.0;
  for (var dy : i32 = -1; dy <= 1; dy = dy + 1) {
    for (var dx : i32 = -1; dx <= 1; dx = dx + 1) {
      let su = uv + vec2<f32>(f32(dx), f32(dy)) * texel;
      var res = 0.0;
      if (cascade == 0u) { res = textureSampleCompare(shadowMap0, shadowSampler, su, depth); }
      else if (cascade == 1u) { res = textureSampleCompare(shadowMap1, shadowSampler, su, depth); }
      else if (cascade == 2u) { res = textureSampleCompare(shadowMap2, shadowSampler, su, depth); }
      else { res = textureSampleCompare(shadowMap3, shadowSampler, su, depth); }
      sum = sum + res;
    }
  }
  let lit = sum / 9.0;
  return mix(1.0, lit, step(0.05, NdotL));
}

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  let kind = object.uvFlags.z;
  let alphaMode = object.uvFlags.w;
  var baseColor = object.baseColor * textureSampleLevel(baseColorTex, texSampler, input.uv, 0.0);
  if (kind == 4.0) {
    let h = input.worldPos.y;
    let flatness = abs(input.normal.y);
    var grass = vec3<f32>(0.22, 0.42, 0.14);
    var rock = vec3<f32>(0.38, 0.36, 0.34);
    var sand = vec3<f32>(0.62, 0.55, 0.38);
    var snow = vec3<f32>(0.85, 0.88, 0.92);
    var c = mix(sand, grass, saturate1(smoothstep(0.4, 2.2, h)));
    c = mix(c, rock, saturate1(smoothstep(3.5, 9.0, h)));
    c = mix(c, snow, saturate1(smoothstep(12.0, 18.0, h)));
    c = mix(rock, c, saturate1(flatness * 1.6));
    baseColor = vec4<f32>(c, 1.0);
  }
  if (alphaMode == 1.0 && baseColor.a < object.params.w) { discard; }
  var N = normalize(input.normal);
  if (kind != 4.0) {
    let sampled = textureSampleLevel(normalTex, texSampler, input.uv, 0.0).xyz * 2.0 - vec3<f32>(1.0);
    let nScale = object.params.z;
    if (nScale > 0.0) {
      let nTangent = normalize(sampled * vec3<f32>(nScale, nScale, 1.0));
      N = normalize(input.tangent * nTangent.x + input.bitangent * nTangent.y + N * nTangent.z);
    }
  }
  if (kind == 2.0) {
    let V = normalize(globals.camPos.xyz - input.worldPos);
    let L = normalize(-globals.sunDir.xyz);
    let H = normalize(V + L);
    let fres = 0.02 + 0.98 * pow(saturate1(1.0 - dot(V, N)), 5.0);
    let spec = pow(saturate1(dot(N, H)), 220.0) * 3.0;
    let depthFade = saturate1((input.worldPos.y + 0.35) * 2.0);
    var water = globals.ambientSky.xyz * 0.35 + globals.sunColor.xyz * spec * max(dot(N, L), 0.0);
    water = mix(vec3<f32>(0.02, 0.12, 0.18), water, fres * 0.9 + 0.1);
    water = mix(water * 0.35, water, depthFade);
    let alpha = mix(0.55, 0.92, fres);
    return vec4<f32>(water, alpha);
  }
  let V = normalize(globals.camPos.xyz - input.worldPos);
  let NdotV = max(dot(N, V), 1e-4);
  let metallic = object.params.x;
  let roughness = max(object.params.y, 0.045);
  let F0 = mix(vec3<f32>(0.04), baseColor.rgb, metallic);
  var diffuse = vec3<f32>(0.0);
  var specular = vec3<f32>(0.0);
  let L = normalize(-globals.sunDir.xyz);
  let H = normalize(V + L);
  let NdotL = max(dot(N, L), 0.0);
  let NdotH = max(dot(N, H), 0.0);
  let shadow = sampleShadow(input.worldPos, NdotL);
  let D = distributionGGX(NdotH, roughness);
  let G = geometrySmith(NdotV, NdotL, roughness);
  let F = fresnelSchlick(max(dot(H, V), 0.0), F0);
  let spec = (D * G / max(4.0 * NdotV * NdotL, 1e-4)) * NdotL * shadow;
  let kd = (vec3<f32>(1.0) - F) * (1.0 - metallic);
  diffuse = diffuse + kd * baseColor.rgb * NdotL * shadow;
  specular = specular + spec * globals.sunColor.xyz;
  let count = u32(lightUbo.count.x);
  for (var i : u32 = 0u; i < count; i = i + 1u) {
    let light = lightUbo.lights[i];
    let lType = light.posType.w;
    var Ld = light.posType.xyz - input.worldPos;
    if (lType < 0.5) { Ld = -light.dirRange.xyz; }
    let dist = length(Ld);
    let Ldirm = Ld / max(dist, 1e-5);
    let att = 1.0 - saturate1(dist / max(light.dirRange.w, 1e-3));
    let att2 = att * att;
    var spot = 1.0;
    if (lType > 1.5) {
      let cd = dot(-Ldirm, normalize(light.dirRange.xyz));
      spot = saturate1((cd - light.coneParams.y) / max(light.coneParams.x - light.coneParams.y, 1e-4));
    }
    let H2 = normalize(V + Ldirm);
    let NdotL2 = max(dot(N, Ldirm), 0.0);
    let NdotH2 = max(dot(N, H2), 0.0);
    let D2 = distributionGGX(NdotH2, roughness);
    let G2 = geometrySmith(NdotV, NdotL2, roughness);
    let F2 = fresnelSchlick(max(dot(H2, V), 0.0), F0);
    let spec2 = (D2 * G2 / max(4.0 * NdotV * NdotL2, 1e-4)) * NdotL2;
    let kd2 = (vec3<f32>(1.0) - F2) * (1.0 - metallic);
    let radiance = light.colorIntensity.xyz * light.colorIntensity.w * att2 * spot;
    diffuse = diffuse + kd2 * baseColor.rgb * radiance;
    specular = specular + spec2 * radiance;
  }
  let hemi = mix(globals.ambientSky.xyz * 0.35, globals.ambientSky.xyz, N.y * 0.5 + 0.5);
  let ibl = hemi * baseColor.rgb * (1.0 - roughness * 0.5);
  let emission = object.emissive.xyz * object.emissive.w;
  var color = diffuse + specular + ibl + emission;
  let fogDensity = globals.params.z;
  let fogAmount = 1.0 - exp(-fogDensity * input.cascadeDist);
  let fogColor = mix(globals.ambientSky.xyz, globals.sunColor.xyz, 0.25);
  color = mix(color, fogColor, saturate1(fogAmount));
  if (object.uvFlags.z < 0.5 && object.uvFlags.w < 0.5) {
  } else if (alphaMode == 2.0) {
    return vec4<f32>(color, baseColor.a);
  }
  return vec4<f32>(color, 1.0);
}
`;

function wgslPbr(): string {
  return WGSL_PBR.replace(/NUM_CASCADES_I - 1u/g, "3u");
}

const GLSL_PBR = /* glsl */ `
${GLSL_GLOBALS}
${GLSL_COMMON}
precision highp float;

uniform sampler2DShadow shadowMap0;
uniform sampler2DShadow shadowMap1;
uniform sampler2DShadow shadowMap2;
uniform sampler2DShadow shadowMap3;
uniform sampler2D baseColorTex;
uniform sampler2D normalTex;

#ifdef VERT
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_normal;
layout(location = 2) in vec2 a_uv;
layout(location = 3) in vec4 a_tangent;

layout(location = 0) out vec3 v_worldPos;
layout(location = 1) out vec3 v_normal;
layout(location = 2) out vec2 v_uv;
layout(location = 3) out vec3 v_tangent;
layout(location = 4) out vec3 v_bitangent;
layout(location = 5) out vec4 v_prevClipPos;
layout(location = 6) out float v_cascadeDist;

vec3 gerstner(vec3 p, float t) {
  float amp = 0.12;
  vec2 k1 = vec2(0.28, 0.16);
  vec2 k2 = vec2(-0.19, 0.31);
  float w1 = dot(k1, p.xz) + t * 1.7;
  float w2 = dot(k2, p.xz) + t * 2.3;
  p.y += amp * sin(w1) + amp * 0.6 * sin(w2);
  p.x += amp * 0.5 * cos(w1);
  p.z += amp * 0.5 * cos(w2);
  return p;
}

void main() {
  vec4 worldPos4 = model * vec4(a_position, 1.0);
  float kind = uvFlags.z;
  if (kind == 2.0) {
    worldPos4 = vec4(gerstner(worldPos4.xyz, sunDir.w), 1.0);
  }
  if (kind == 3.0 && extra.x > 0.0) {
    float sway = sin(sunDir.w * 1.9 + worldPos4.x * 0.7 + worldPos4.z * 0.5) * 0.06;
    worldPos4.x += sway * a_uv.y * extra.x;
    worldPos4.z += sway * 0.6 * a_uv.y * extra.x;
  }
  v_worldPos = worldPos4.xyz;
  gl_Position = viewProj * worldPos4;
  v_prevClipPos = viewProj * (prevModel * vec4(a_position, 1.0));
  vec3 nrm = normalize((model * vec4(a_normal, 0.0)).xyz);
  v_normal = nrm;
  vec3 tang = normalize((model * vec4(a_tangent.xyz, 0.0)).xyz);
  v_tangent = tang;
  v_bitangent = normalize(cross(nrm, tang) * a_tangent.w);
  v_uv = a_uv * uvFlags.xy;
  v_cascadeDist = length(worldPos4.xyz - camPos.xyz);
}
#else
layout(location = 0) in vec3 v_worldPos;
layout(location = 1) in vec3 v_normal;
layout(location = 2) in vec2 v_uv;
layout(location = 3) in vec3 v_tangent;
layout(location = 4) in vec3 v_bitangent;
layout(location = 5) in vec4 v_prevClipPos;
layout(location = 6) in float v_cascadeDist;

layout(location = 0) out vec4 o_color;

float pcf(sampler2DShadow smap, vec2 uv, float depth, float texel) {
  float sum = 0.0;
  for (int dy = -1; dy <= 1; dy++) {
    for (int dx = -1; dx <= 1; dx++) {
      sum += texture(smap, vec3(uv + vec2(float(dx), float(dy)) * texel, depth));
    }
  }
  return sum / 9.0;
}

float sampleShadow(vec3 worldPos, float NdotL) {
  int cascade = 3;
  float d = distance(worldPos, camPos.xyz);
  for (int i = 0; i < 3; i++) {
    if (cascadeSplits[i] > d) { cascade = i; break; }
  }
  vec4 shadowCoord;
  if (cascade == 0) { shadowCoord = shadowMat0 * vec4(worldPos, 1.0); }
  else if (cascade == 1) { shadowCoord = shadowMat1 * vec4(worldPos, 1.0); }
  else if (cascade == 2) { shadowCoord = shadowMat2 * vec4(worldPos, 1.0); }
  else { shadowCoord = shadowMat3 * vec4(worldPos, 1.0); }
  if (shadowCoord.w <= 0.0) { return 1.0; }
  vec3 sc = shadowCoord.xyz / shadowCoord.w;
  if (sc.x < 0.0 || sc.x > 1.0 || sc.y < 0.0 || sc.y > 1.0) { return 1.0; }
  float texel = 1.5 / params.x;
  float lit;
  if (cascade == 0) { lit = pcf(shadowMap0, sc.xy, sc.z - 0.0015, texel); }
  else if (cascade == 1) { lit = pcf(shadowMap1, sc.xy, sc.z - 0.0015, texel); }
  else if (cascade == 2) { lit = pcf(shadowMap2, sc.xy, sc.z - 0.0015, texel); }
  else { lit = pcf(shadowMap3, sc.xy, sc.z - 0.0015, texel); }
  return mix(1.0, lit, step(0.05, NdotL));
}

void main() {
  float kind = uvFlags.z;
  float alphaMode = uvFlags.w;
  vec4 base = baseColor * texture(baseColorTex, v_uv);
  if (kind == 4.0) {
    float h = v_worldPos.y;
    float flatness = abs(v_normal.y);
    vec3 grass = vec3(0.22, 0.42, 0.14);
    vec3 rock = vec3(0.38, 0.36, 0.34);
    vec3 sand = vec3(0.62, 0.55, 0.38);
    vec3 snow = vec3(0.85, 0.88, 0.92);
    vec3 c = mix(sand, grass, saturate1(smoothstep(0.4, 2.2, h)));
    c = mix(c, rock, saturate1(smoothstep(3.5, 9.0, h)));
    c = mix(c, snow, saturate1(smoothstep(12.0, 18.0, h)));
    c = mix(rock, c, saturate1(flatness * 1.6));
    base = vec4(c, 1.0);
  }
  if (alphaMode == 1.0 && base.a < params.w) { discard; }
  vec3 N = normalize(v_normal);
  if (kind != 4.0) {
    vec3 sampled = texture(normalTex, v_uv).xyz * 2.0 - vec3(1.0);
    float nScale = params.z;
    if (nScale > 0.0) {
      vec3 nTangent = normalize(sampled * vec3(nScale, nScale, 1.0));
      N = normalize(v_tangent * nTangent.x + v_bitangent * nTangent.y + N * nTangent.z);
    }
  }
  if (kind == 2.0) {
    vec3 V = normalize(camPos.xyz - v_worldPos);
    vec3 L = normalize(-sunDir.xyz);
    vec3 H = normalize(V + L);
    float fres = 0.02 + 0.98 * pow(saturate1(1.0 - dot(V, N)), 5.0);
    float spec = pow(saturate1(dot(N, H)), 220.0) * 3.0;
    float depthFade = saturate1((v_worldPos.y + 0.35) * 2.0);
    vec3 water = ambientSky.xyz * 0.35 + sunColor.xyz * spec * max(dot(N, L), 0.0);
    water = mix(vec3(0.02, 0.12, 0.18), water, fres * 0.9 + 0.1);
    water = mix(water * 0.35, water, depthFade);
    float alpha = mix(0.55, 0.92, fres);
    o_color = vec4(water, alpha);
    return;
  }
  vec3 V = normalize(camPos.xyz - v_worldPos);
  float NdotV = max(dot(N, V), 1e-4);
  float metallic = params.x;
  float roughness = max(params.y, 0.045);
  vec3 F0 = mix(vec3(0.04), base.rgb, metallic);
  vec3 diffuse = vec3(0.0);
  vec3 specular = vec3(0.0);
  vec3 L = normalize(-sunDir.xyz);
  vec3 H = normalize(V + L);
  float NdotL = max(dot(N, L), 0.0);
  float NdotH = max(dot(N, H), 0.0);
  float shadow = sampleShadow(v_worldPos, NdotL);
  float D = distributionGGX(NdotH, roughness);
  float G = geometrySmith(NdotV, NdotL, roughness);
  vec3 F = fresnelSchlick(max(dot(H, V), 0.0), F0);
  float spec = (D * G / max(4.0 * NdotV * NdotL, 1e-4)) * NdotL * shadow;
  vec3 kd = (vec3(1.0) - F) * (1.0 - metallic);
  diffuse += kd * base.rgb * NdotL * shadow;
  specular += spec * sunColor.xyz;
  int count = int(lightCount.x);
  for (int i = 0; i < ${MAX_LIGHTS}; i++) {
    if (i >= count) { break; }
    Light light = lights[i];
    float lType = light.posType.w;
    vec3 Ld = light.posType.xyz - v_worldPos;
    if (lType < 0.5) { Ld = -light.dirRange.xyz; }
    float dist = length(Ld);
    vec3 Ldirm = Ld / max(dist, 1e-5);
    float att = 1.0 - saturate1(dist / max(light.dirRange.w, 1e-3));
    float att2 = att * att;
    float spot = 1.0;
    if (lType > 1.5) {
      float cd = dot(-Ldirm, normalize(light.dirRange.xyz));
      spot = saturate1((cd - light.coneParams.y) / max(light.coneParams.x - light.coneParams.y, 1e-4));
    }
    vec3 H2 = normalize(V + Ldirm);
    float NdotL2 = max(dot(N, Ldirm), 0.0);
    float NdotH2 = max(dot(N, H2), 0.0);
    float D2 = distributionGGX(NdotH2, roughness);
    float G2 = geometrySmith(NdotV, NdotL2, roughness);
    vec3 F2 = fresnelSchlick(max(dot(H2, V), 0.0), F0);
    float spec2 = (D2 * G2 / max(4.0 * NdotV * NdotL2, 1e-4)) * NdotL2;
    vec3 kd2 = (vec3(1.0) - F2) * (1.0 - metallic);
    vec3 radiance = light.colorIntensity.xyz * light.colorIntensity.w * att2 * spot;
    diffuse += kd2 * base.rgb * radiance;
    specular += spec2 * radiance;
  }
  vec3 hemi = mix(ambientSky.xyz * 0.35, ambientSky.xyz, N.y * 0.5 + 0.5);
  vec3 ibl = hemi * base.rgb * (1.0 - roughness * 0.5);
  vec3 emission = emissive.xyz * emissive.w;
  vec3 color = diffuse + specular + ibl + emission;
  float fogDensity = params.z;
  float fogAmount = 1.0 - exp(-fogDensity * v_cascadeDist);
  vec3 fogColor = mix(ambientSky.xyz, sunColor.xyz, 0.25);
  color = mix(color, fogColor, saturate1(fogAmount));
  if (alphaMode == 2.0) {
    o_color = vec4(color, base.a);
  } else {
    o_color = vec4(color, 1.0);
  }
}
#endif
`;

export const PBR_SHADER_SOURCE: Record<BackendKind, string> = {
  webgpu: wgslPbr(),
  webgl2: GLSL_PBR,
};

export const DEPTH_SHADER_SOURCE: Record<BackendKind, string> = {
  webgpu: /* wgsl */ `
${WGSL_GLOBALS}
@group(0) @binding(0) var<uniform> globals : Globals;
@group(1) @binding(0) var<uniform> object : Object;

struct VSIn { @location(0) position : vec3<f32> };

@vertex
fn vs_main(input : VSIn) -> @builtin(position) vec4<f32> {
  return globals.viewProj * (object.model * vec4<f32>(input.position, 1.0));
}
`,
  webgl2: /* glsl */ `
${GLSL_GLOBALS}
precision highp float;
layout(location = 0) in vec3 a_position;
void main() {
  gl_Position = viewProj * (model * vec4(a_position, 1.0));
}
`,
};

export const SKY_SHADER_SOURCE: Record<BackendKind, string> = {
  webgpu: /* wgsl */ `
${WGSL_GLOBALS}
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> globals : Globals;

struct VSOut {
  @builtin(position) pos : vec4<f32>,
  @location(0) rayDir : vec3<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var out : VSOut;
  let xy = p[vi];
  out.pos = vec4<f32>(xy, 0.9999, 1.0);
  let ndc = vec4<f32>(xy, 1.0, 1.0);
  let world = globals.invViewProj * ndc;
  out.rayDir = normalize(world.xyz / world.w - globals.camPos.xyz);
  return out;
}

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  let dir = normalize(input.rayDir);
  let up = vec3<f32>(0.0, 1.0, 0.0);
  let h = saturate1(dir.y * 0.5 + 0.5);
  let sunDir = normalize(globals.sunDir.xyz);
  let sunAmount = max(dot(dir, sunDir), 0.0);
  var sky = mix(vec3<f32>(0.45, 0.55, 0.7), vec3<f32>(0.12, 0.3, 0.62), pow(h, 0.7));
  sky = sky * globals.ambientSky.w;
  sky = sky + globals.sunColor.xyz * pow(sunAmount, 350.0) * 8.0;
  sky = sky + globals.sunColor.xyz * pow(sunAmount, 8.0) * 0.25;
  sky = sky + vec3<f32>(0.9, 0.85, 0.75) * pow(1.0 - abs(dir.y), 6.0) * 0.25 * globals.ambientSky.w;
  let below = step(dir.y, 0.0);
  sky = mix(sky, vec3<f32>(0.2, 0.22, 0.24) * globals.ambientSky.w, below);
  return vec4<f32>(sky, 1.0);
}
`,
  webgl2: /* glsl */ `
${GLSL_GLOBALS}
${GLSL_COMMON}
precision highp float;

#ifdef VERT
out vec3 v_rayDir;
void main() {
  vec2 xy = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[gl_VertexID];
  gl_Position = vec4(xy, 0.9999, 1.0);
  vec4 world = invViewProj * vec4(xy, 1.0, 1.0);
  v_rayDir = normalize(world.xyz / world.w - camPos.xyz);
}
#else
layout(location = 0) out vec4 o_color;
in vec3 v_rayDir;
void main() {
  vec3 dir = normalize(v_rayDir);
  float h = saturate1(dir.y * 0.5 + 0.5);
  vec3 sd = normalize(sunDir.xyz);
  float sunAmount = max(dot(dir, sd), 0.0);
  vec3 sky = mix(vec3(0.45, 0.55, 0.7), vec3(0.12, 0.3, 0.62), pow(h, 0.7));
  sky = sky * ambientSky.w;
  sky += sunColor.xyz * pow(sunAmount, 350.0) * 8.0;
  sky += sunColor.xyz * pow(sunAmount, 8.0) * 0.25;
  sky += vec3(0.9, 0.85, 0.75) * pow(1.0 - abs(dir.y), 6.0) * 0.25 * ambientSky.w;
  float below = step(dir.y, 0.0);
  sky = mix(sky, vec3(0.2, 0.22, 0.24) * ambientSky.w, below);
  o_color = vec4(sky, 1.0);
}
#endif
`,
};

export const POST_SHADERS: Record<"bright" | "blur" | "composite", Record<BackendKind, string>> = {
  bright: {
    webgpu: /* wgsl */ `
struct PostParams { threshold : vec4<f32>, texel : vec4<f32> };
@group(0) @binding(0) var<uniform> post : PostParams;
@group(0) @binding(1) var srcTex : texture_2d<f32>;
@group(0) @binding(2) var srcSampler : sampler;

struct VSOut { @builtin(position) pos : vec4<f32>, @location(0) uv : vec2<f32> };

@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var out : VSOut;
  out.pos = vec4<f32>(p[vi], 0.0, 1.0);
  out.uv = (p[vi] + vec2<f32>(1.0)) * 0.5;
  out.uv.y = 1.0 - out.uv.y;
  return out;
}

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  let c = textureSampleLevel(srcTex, srcSampler, input.uv, 0.0).rgb;
  let l = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let w = saturate1((l - post.threshold.x) / max(post.threshold.y, 1e-4));
  return vec4<f32>(c * w, 1.0);
}
`,
    webgl2: /* glsl */ `
precision highp float;
layout(std140) uniform PostParams { vec4 threshold; vec4 texel; };
uniform sampler2D srcTex;
#ifdef VERT
out vec2 v_uv;
void main() {
  vec2 xy = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[gl_VertexID];
  gl_Position = vec4(xy, 0.0, 1.0);
  v_uv = (xy + 1.0) * 0.5;
  v_uv.y = 1.0 - v_uv.y;
}
#else
layout(location = 0) in vec2 v_uv;
layout(location = 0) out vec4 o_color;
float saturate1(float x) { return clamp(x, 0.0, 1.0); }
void main() {
  vec3 c = texture(srcTex, v_uv).rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float w = saturate1((l - threshold.x) / max(threshold.y, 1e-4));
  o_color = vec4(c * w, 1.0);
}
#endif
`,
  },
  blur: {
    webgpu: /* wgsl */ `
struct PostParams { threshold : vec4<f32>, texel : vec4<f32> };
@group(0) @binding(0) var<uniform> post : PostParams;
@group(0) @binding(1) var srcTex : texture_2d<f32>;
@group(0) @binding(2) var srcSampler : sampler;

struct VSOut { @builtin(position) pos : vec4<f32>, @location(0) uv : vec2<f32> };

@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var out : VSOut;
  out.pos = vec4<f32>(p[vi], 0.0, 1.0);
  out.uv = (p[vi] + vec2<f32>(1.0)) * 0.5;
  out.uv.y = 1.0 - out.uv.y;
  return out;
}

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  var sum = vec3<f32>(0.0);
  var weights = array<f32, 5>(0.227, 0.194, 0.121, 0.054, 0.016);
  for (var i = 0; i < 5; i = i + 1) {
    let off = post.texel.xy * f32(i);
    let w = weights[i];
    sum = sum + textureSampleLevel(srcTex, srcSampler, input.uv + off, 0.0).rgb * w;
    if (i > 0) {
      sum = sum + textureSampleLevel(srcTex, srcSampler, input.uv - off, 0.0).rgb * w;
    }
  }
  return vec4<f32>(sum, 1.0);
}
`,
    webgl2: /* glsl */ `
precision highp float;
layout(std140) uniform PostParams { vec4 threshold; vec4 texel; };
uniform sampler2D srcTex;
#ifdef VERT
out vec2 v_uv;
void main() {
  vec2 xy = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[gl_VertexID];
  gl_Position = vec4(xy, 0.0, 1.0);
  v_uv = (xy + 1.0) * 0.5;
  v_uv.y = 1.0 - v_uv.y;
}
#else
layout(location = 0) in vec2 v_uv;
layout(location = 0) out vec4 o_color;
void main() {
  vec3 sum = vec3(0.0);
  float weights[5];
  weights[0] = 0.227; weights[1] = 0.194; weights[2] = 0.121; weights[3] = 0.054; weights[4] = 0.016;
  for (int i = 0; i < 5; i++) {
    vec2 off = texel.xy * float(i);
    float w = weights[i];
    sum += texture(srcTex, v_uv + off).rgb * w;
    if (i > 0) { sum += texture(srcTex, v_uv - off).rgb * w; }
  }
  o_color = vec4(sum, 1.0);
}
#endif
`,
  },
  composite: {
    webgpu: /* wgsl */ `
${WGSL_COMMON}
struct PostParams { threshold : vec4<f32>, texel : vec4<f32> };
struct CompositeParams {
  exposure : vec4<f32>,
  fxaa : vec4<f32>,
  timeGrain : vec4<f32>,
  bloomVignette : vec4<f32>,
};
@group(0) @binding(0) var<uniform> post : PostParams;
@group(0) @binding(1) var srcTex : texture_2d<f32>;
@group(0) @binding(2) var srcSampler : sampler;
@group(0) @binding(3) var bloomTex : texture_2d<f32>;
@group(0) @binding(4) var<uniform> composite : CompositeParams;

struct VSOut { @builtin(position) pos : vec4<f32>, @location(0) uv : vec2<f32> };

@vertex
fn vs_main(@builtin(vertex_index) vi : u32) -> VSOut {
  var p = array<vec2<f32>, 3>(vec2<f32>(-1.0, -1.0), vec2<f32>(3.0, -1.0), vec2<f32>(-1.0, 3.0));
  var out : VSOut;
  out.pos = vec4<f32>(p[vi], 0.0, 1.0);
  out.uv = (p[vi] + vec2<f32>(1.0)) * 0.5;
  out.uv.y = 1.0 - out.uv.y;
  return out;
}

fn luminance(c : vec3<f32>) -> f32 { return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)); }

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  var color = vec3<f32>(0.0);
  let res = post.texel.zw;
  if (composite.fxaa.x > 0.5) {
    let lM = luminance(textureSampleLevel(srcTex, srcSampler, input.uv, 0.0).rgb);
    let lN = luminance(textureSampleLevel(srcTex, srcSampler, input.uv + vec2<f32>(0.0, post.texel.w), 0.0).rgb);
    let lS = luminance(textureSampleLevel(srcTex, srcSampler, input.uv - vec2<f32>(0.0, post.texel.w), 0.0).rgb);
    let lE = luminance(textureSampleLevel(srcTex, srcSampler, input.uv + vec2<f32>(post.texel.z, 0.0), 0.0).rgb);
    let lW = luminance(textureSampleLevel(srcTex, srcSampler, input.uv - vec2<f32>(post.texel.z, 0.0), 0.0).rgb);
    let lMin = min(lM, min(min(lN, lS), min(lE, lW)));
    let lMax = max(lM, max(max(lN, lS), max(lE, lW)));
    if (lMax - lMin > 0.08) {
      let dirs = vec2<f32>(-1.0, 1.0) * post.texel.zw;
      let blur = (
        textureSampleLevel(srcTex, srcSampler, input.uv + dirs * 0.5, 0.0).rgb +
        textureSampleLevel(srcTex, srcSampler, input.uv - dirs * 0.5, 0.0).rgb +
        textureSampleLevel(srcTex, srcSampler, input.uv + vec2<f32>(0.0, post.texel.w), 0.0).rgb +
        textureSampleLevel(srcTex, srcSampler, input.uv - vec2<f32>(0.0, post.texel.w), 0.0).rgb) * 0.25;
      color = mix(textureSampleLevel(srcTex, srcSampler, input.uv, 0.0).rgb, blur, 0.85);
    } else {
      color = textureSampleLevel(srcTex, srcSampler, input.uv, 0.0).rgb;
    }
  } else {
    color = textureSampleLevel(srcTex, srcSampler, input.uv, 0.0).rgb;
  }
  let bloom = textureSampleLevel(bloomTex, srcSampler, input.uv, 0.0).rgb;
  color = color + bloom * composite.bloomVignette.x;
  color = color * composite.exposure.x;
  color = acesFilm(color);
  let d = distance(input.uv, vec2<f32>(0.5));
  let vig = smoothstep(0.85, 0.3, d);
  color = color * mix(1.0, vig, composite.bloomVignette.y);
  let grain = fract(sin(dot(input.uv * res + composite.timeGrain.x, vec2<f32>(12.9898, 78.233))) * 43758.5453) - 0.5;
  color = color + grain * composite.timeGrain.y;
  let gamma = pow(max(color, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
  return vec4<f32>(gamma, 1.0);
}
`,
    webgl2: /* glsl */ `
${GLSL_COMMON}
precision highp float;
layout(std140) uniform PostParams { vec4 threshold; vec4 texel; };
layout(std140) uniform CompositeParams {
  vec4 exposure;
  vec4 fxaa;
  vec4 timeGrain;
  vec4 bloomVignette;
};
uniform sampler2D srcTex;
uniform sampler2D bloomTex;
#ifdef VERT
out vec2 v_uv;
void main() {
  vec2 xy = vec2[3](vec2(-1.0, -1.0), vec2(3.0, -1.0), vec2(-1.0, 3.0))[gl_VertexID];
  gl_Position = vec4(xy, 0.0, 1.0);
  v_uv = (xy + 1.0) * 0.5;
  v_uv.y = 1.0 - v_uv.y;
}
#else
layout(location = 0) in vec2 v_uv;
layout(location = 0) out vec4 o_color;
float luminance(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
void main() {
  vec3 color;
  if (fxaa.x > 0.5) {
    float lM = luminance(texture(srcTex, v_uv).rgb);
    float lN = luminance(texture(srcTex, v_uv + vec2(0.0, texel.w)).rgb);
    float lS = luminance(texture(srcTex, v_uv - vec2(0.0, texel.w)).rgb);
    float lE = luminance(texture(srcTex, v_uv + vec2(texel.z, 0.0)).rgb);
    float lW = luminance(texture(srcTex, v_uv - vec2(texel.z, 0.0)).rgb);
    float lMin = min(lM, min(min(lN, lS), min(lE, lW)));
    float lMax = max(lM, max(max(lN, lS), max(lE, lW)));
    if (lMax - lMin > 0.08) {
      vec2 dirs = vec2(-1.0, 1.0) * texel.zw;
      vec3 blur = (
        texture(srcTex, v_uv + dirs * 0.5).rgb +
        texture(srcTex, v_uv - dirs * 0.5).rgb +
        texture(srcTex, v_uv + vec2(0.0, texel.w)).rgb +
        texture(srcTex, v_uv - vec2(0.0, texel.w)).rgb) * 0.25;
      color = mix(texture(srcTex, v_uv).rgb, blur, 0.85);
    } else {
      color = texture(srcTex, v_uv).rgb;
    }
  } else {
    color = texture(srcTex, v_uv).rgb;
  }
  vec3 bloom = texture(bloomTex, v_uv).rgb;
  color += bloom * bloomVignette.x;
  color *= exposure.x;
  color = acesFilm(color);
  float d = distance(v_uv, vec2(0.5));
  float vig = smoothstep(0.85, 0.3, d);
  color *= mix(1.0, vig, bloomVignette.y);
  float grain = fract(sin(dot(v_uv * texel.zw + timeGrain.x, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  color += grain * timeGrain.y;
  o_color = vec4(pow(max(color, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
#endif
`,
  },
};

export const PARTICLE_SIM_SHADER: Record<BackendKind, string> = {
  webgpu: /* wgsl */ `
struct Particle {
  pos : vec4<f32>,
  vel : vec4<f32>,
  color : vec4<f32>,
  lifeSize : vec4<f32>,
};

struct SimParams {
  dt : vec4<f32>,
  gravity : vec4<f32>,
  emitOrigin : vec4<f32>,
  counters : vec4<f32>,
};

@group(0) @binding(0) var<storage, read_write> particles : array<Particle>;
@group(0) @binding(1) var<uniform> sim : SimParams;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
  let i = gid.x;
  if (i >= u32(sim.counters.w)) { return; }
  var p = particles[i];
  if (p.lifeSize.x <= 0.0) {
    let seed = f32(i) * 0.618 + sim.counters.x;
    p.pos = vec4<f32>(sim.emitOrigin.xyz + vec3<f32>(fract(seed) - 0.5, fract(seed * 2.3) - 0.5, fract(seed * 3.7) - 0.5) * 0.4, 1.0);
    p.vel = vec4<f32>(vec3<f32>(fract(seed * 5.1) - 0.5, fract(seed * 7.7), fract(seed * 9.3) - 0.5) * sim.counters.y, 0.0);
    p.lifeSize = vec4<f32>(mix(sim.dt.z, sim.dt.w, fract(seed * 11.1)), p.lifeSize.w);
    p.color = vec4<f32>(1.0, 1.0, 1.0, 1.0);
  }
  let dt = sim.dt.x;
  p.vel = p.vel + vec4<f32>(sim.gravity.xyz, 0.0) * dt;
  p.vel = p.vel * (1.0 - sim.counters.z * dt);
  p.pos = p.pos + p.vel * dt;
  p.lifeSize.x = p.lifeSize.x - dt;
  particles[i] = p;
}
`,
  webgl2: "",
};

export const PARTICLE_RENDER_SHADER: Record<BackendKind, string> = {
  webgpu: /* wgsl */ `
${WGSL_GLOBALS}
struct Particle {
  pos : vec4<f32>,
  vel : vec4<f32>,
  color : vec4<f32>,
  lifeSize : vec4<f32>,
};

@group(0) @binding(0) var<uniform> globals : Globals;
@group(0) @binding(1) var<storage, read> particles : array<Particle>;
@group(0) @binding(2) var particleTex : texture_2d<f32>;
@group(0) @binding(3) var texSampler : sampler;

struct VSOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) uv : vec2<f32>,
  @location(1) color : vec4<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vi : u32, @builtin(instance_index) ii : u32) -> VSOut {
  let p = particles[ii];
  let quad = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, -1.0), vec2<f32>(1.0, 1.0),
    vec2<f32>(-1.0, -1.0), vec2<f32>(1.0, 1.0), vec2<f32>(-1.0, 1.0));
  let corner = quad[vi];
  var out : VSOut;
  let clip = globals.viewProj * vec4<f32>(p.pos.xyz, 1.0);
  let size = p.lifeSize.w * 0.5;
  out.clipPos = vec4<f32>(clip.xy + corner * vec2<f32>(size, size) * clip.w, clip.z, clip.w);
  out.uv = corner * 0.5 + vec2<f32>(0.5);
  out.color = p.color;
  return out;
}

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  let texColor = textureSampleLevel(particleTex, texSampler, input.uv, 0.0);
  return vec4<f32>(input.color.rgb, input.color.a * texColor.a);
}
`,
  webgl2: /* glsl */ `
precision highp float;
layout(std140) uniform Globals {
  mat4 viewProj;
  mat4 invViewProj;
  vec4 camPos;
  vec4 sunDir;
  vec4 sunColor;
  vec4 ambientSky;
  vec4 cascadeSplits;
  mat4 shadowMat0;
  mat4 shadowMat1;
  mat4 shadowMat2;
  mat4 shadowMat3;
  vec4 resolution;
  vec4 params;
};
#ifdef VERT
layout(location = 0) in vec2 a_corner;
layout(location = 1) in vec4 a_posLife;
layout(location = 2) in vec4 a_colorSize;
uniform sampler2D particleTex;
layout(location = 0) out vec2 v_uv;
layout(location = 1) out vec4 v_color;
void main() {
  vec4 clip = viewProj * vec4(a_posLife.xyz, 1.0);
  float size = a_colorSize.w * 0.5;
  gl_Position = vec4(clip.xy + a_corner * vec2(size, size) * clip.w, clip.z, clip.w);
  v_uv = a_corner * 0.5 + 0.5;
  v_color = vec4(a_colorSize.rgb, a_posLife.w);
}
#else
uniform sampler2D particleTex;
layout(location = 0) in vec2 v_uv;
layout(location = 1) in vec4 v_color;
layout(location = 0) out vec4 o_color;
void main() {
  float alpha = texture(particleTex, v_uv).a * v_color.a;
  o_color = vec4(v_color.rgb, alpha);
}
#endif
`,
};

export const LINE_SHADER_SOURCE: Record<BackendKind, string> = {
  webgpu: /* wgsl */ `
${WGSL_GLOBALS}
@group(0) @binding(0) var<uniform> globals : Globals;

struct VSIn {
  @location(0) position : vec3<f32>,
  @location(1) color : vec3<f32>,
};

struct VSOut {
  @builtin(position) clipPos : vec4<f32>,
  @location(0) color : vec3<f32>,
};

@vertex
fn vs_main(input : VSIn) -> VSOut {
  var out : VSOut;
  out.clipPos = globals.viewProj * vec4<f32>(input.position, 1.0);
  out.color = input.color;
  return out;
}

@fragment
fn fs_main(input : VSOut) -> @location(0) vec4<f32> {
  return vec4<f32>(input.color, 1.0);
}
`,
  webgl2: /* glsl */ `
${GLSL_GLOBALS}
precision highp float;
#ifdef VERT
layout(location = 0) in vec3 a_position;
layout(location = 1) in vec3 a_color;
layout(location = 0) out vec3 v_color;
void main() {
  gl_Position = viewProj * vec4(a_position, 1.0);
  v_color = a_color;
}
#else
layout(location = 0) in vec3 v_color;
layout(location = 0) out vec4 o_color;
void main() {
  o_color = vec4(v_color, 1.0);
}
#endif
`,
};
