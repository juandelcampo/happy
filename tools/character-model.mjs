// Prepara el cuerpo del personaje (solo proyecta sombra) a partir de la
// Universal Animation Library de Quaternius (CC0): deja solo las animaciones
// que usa el juego y lo escribe en public/models/character.glb.
// Uso: node tools/character-model.mjs [glb de origen]
// El origen por defecto es la versión sin desplazamiento propio (sin _RM):
// las animaciones quedan en el lugar y la posición la maneja el juego.

import fs from 'node:fs';

const SRC = process.argv[2] ?? 'assets-src/character/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb';
const OUT = 'public/models/character.glb';
const KEEP = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop', 'Push_Loop', 'Crouch_Idle_Loop'];

const b = fs.readFileSync(SRC);
const jsonLen = b.readUInt32LE(12);
const j = JSON.parse(b.subarray(20, 20 + jsonLen).toString());
const binStart = 20 + jsonLen + 8;
const binLen = b.readUInt32LE(20 + jsonLen);
const bin = b.subarray(binStart, binStart + binLen);

// Solo las animaciones que se usan.
const missing = KEEP.filter((n) => !j.animations.some((a) => a.name === n));
if (missing.length) throw new Error(`Faltan animaciones: ${missing.join(', ')}`);
j.animations = j.animations.filter((a) => KEEP.includes(a.name));

// Qué accesores se siguen usando.
const used = new Set();
for (const m of j.meshes)
  for (const p of m.primitives) {
    for (const v of Object.values(p.attributes)) used.add(v);
    if (p.indices !== undefined) used.add(p.indices);
    for (const t of p.targets ?? []) for (const v of Object.values(t)) used.add(v);
  }
for (const s of j.skins ?? []) if (s.inverseBindMatrices !== undefined) used.add(s.inverseBindMatrices);
for (const a of j.animations) for (const s of a.samplers) used.add(s.input), used.add(s.output);

// Un bufferView nuevo por accesor usado, con sus bytes copiados.
const parts = [];
let offset = 0;
const views = [];
const remap = new Map();
const accessors = [];
for (const [i, acc] of j.accessors.entries()) {
  if (!used.has(i)) continue;
  const bv = j.bufferViews[acc.bufferView];
  const start = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const comp = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType];
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const elem = comp * n;
  const stride = bv.byteStride ?? elem;
  const len = stride * (acc.count - 1) + elem;
  const chunk = bin.subarray(start, start + len);
  const pad = (4 - (len % 4)) % 4;
  views.push({ buffer: 0, byteOffset: offset, byteLength: len, ...(bv.byteStride ? { byteStride: bv.byteStride } : {}), ...(bv.target ? { target: bv.target } : {}) });
  parts.push(chunk, Buffer.alloc(pad));
  offset += len + pad;
  remap.set(i, accessors.length);
  accessors.push({ ...acc, bufferView: views.length - 1, byteOffset: 0 });
}
const re = (i) => remap.get(i);
for (const m of j.meshes)
  for (const p of m.primitives) {
    for (const k of Object.keys(p.attributes)) p.attributes[k] = re(p.attributes[k]);
    if (p.indices !== undefined) p.indices = re(p.indices);
    for (const t of p.targets ?? []) for (const k of Object.keys(t)) t[k] = re(t[k]);
  }
for (const s of j.skins ?? []) if (s.inverseBindMatrices !== undefined) s.inverseBindMatrices = re(s.inverseBindMatrices);
for (const a of j.animations) for (const s of a.samplers) (s.input = re(s.input)), (s.output = re(s.output));
j.accessors = accessors;
j.bufferViews = views;
const newBin = Buffer.concat(parts);
j.buffers = [{ byteLength: newBin.length }];

// GLB: cabecera, JSON (relleno con espacios) y binario.
let json = Buffer.from(JSON.stringify(j));
json = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
const head = Buffer.alloc(12);
head.writeUInt32LE(0x46546c67, 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + 8 + json.length + 8 + newBin.length, 8);
const jh = Buffer.alloc(8);
jh.writeUInt32LE(json.length, 0);
jh.writeUInt32LE(0x4e4f534a, 4);
const bh = Buffer.alloc(8);
bh.writeUInt32LE(newBin.length, 0);
bh.writeUInt32LE(0x004e4942, 4);
fs.writeFileSync(OUT, Buffer.concat([head, jh, json, bh, newBin]));
console.log(`${OUT}: ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB · animaciones: ${j.animations.map((a) => a.name).join(', ')}`);
