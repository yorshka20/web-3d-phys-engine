import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { bakeCurve, cookEntityVfx, createEntityStats, customCurve } from '../vfx-entity.mjs';

const key = (time, value, slope) => ({
  time,
  value,
  inSlope: slope,
  outSlope: slope,
  weightedMode: 0,
  inWeight: 1 / 3,
  outWeight: 1 / 3,
});
const curve = (...keys) => ({ m_Curve: keys, m_PreInfinity: 2, m_PostInfinity: 2 });
const empty = curve();

// An excerpt of the export's P_exhibit_wpn_appear_endminf (a weapon's appear dissolve), with
// the PathIDs written as the export writes them: bare 64-bit JSON numbers
const dissolveJson = `{"schemaVersion":1,"effect":"wpn_appear","materials":{},"data":{
"m_Script":{"m_FileID":1,"m_PathID":3275400049432827825},"m_Name":"wpn_appear","data":{
"priorityType":0,"rendererMask":-1,"useScaledTime":1,"allowSimultaneous":0,"loop":1,
"duration":0.6,"uvSet":0,"restoreMaterialPropertiesOnStop":0,"useCutoffPosY":1,
"useCutoffPosYAutoBounds":1,"cutoffPosYAbsoluteBounds":3.0,"useCutoffLocalDirection":1,
"cutoffDirection":{"x":0.5,"y":1.15,"z":0.0},"cutoffUseDissolve":0.0,"stopShadowCasting":0,
"dissolveTexture":{"m_FileID":2,"m_PathID":4275033587688225551},
"dissolveTextureTillingOffset":{"x":1.0,"y":1.0,"z":0.0,"w":0.0},"dissolveEdgeSharp":1.0,
"dissolveEmissiveColor":{"r":766.9961,"g":766.9961,"b":766.9961,"a":1.0},
"dissolveEmissiveEdge":0.05,"useLocalScreenUV":0,
"dissolveValueCurve":${JSON.stringify(curve(key(0, 1, -1), key(1, 0, -1)))},
"cutoffPosYCurve":${JSON.stringify(curve(key(0, 0, 1.037), key(1, 1.037, 1.037)))},
"useLoopCurve":0,"loopDuration":1.0,"dissolveValueLoopCurve":${JSON.stringify(empty)},
"cutoffPosYLoopCurve":${JSON.stringify(empty)},"useEndCurve":0,"endDuration":1.0,
"dissolveValueEndCurve":${JSON.stringify(empty)},"cutoffPosYEndCurve":${JSON.stringify(empty)}}}}`;

const additiveData = {
  priorityType: 0,
  rendererMask: -67108865,
  useScaledTime: 1,
  enableVertColorIfMeshHasVFXVertColor: 1,
  material: { m_FileID: 2, m_PathID: '__MATERIAL__' },
  loop: 0,
  useDissolveCurve: 0,
  useScanCurve: 0,
  useCutoffPosY: 0,
  useCutoffPosYAutoBounds: 1,
  cutoffPosYAbsoluteBounds: 5.0,
  useCutoffLocalDirection: 1,
  cutoffDirection: { x: 0, y: 0.97, z: 0 },
  duration: 0.72,
  useStartCurve: 1,
  opacityCurve: curve(key(0, 0.25, 0), key(1, 0, 0)),
  dissolveCurve: curve(key(0, 1, 0), key(1, 1, 0)),
  scanCurve: empty,
  cutoffPosYCurve: empty,
  customCurves: [
    {
      propertyName: '_Intensity',
      propertyType: 3,
      curve: { curve: curve(key(0, -1, 4), key(1, 3, 4)), rangeLimit: { x: 0, y: 2 } },
    },
    { propertyName: '_Tint', propertyType: 0, gradient: {} },
  ],
  useLoopCurve: 0,
  loopDuration: 1,
  loopCurve: empty,
  dissolveLoopCurve: empty,
  customLoopCurves: [],
  useEndCurve: 0,
  endDuration: 1,
  endCurve: empty,
  dissolveEndCurve: empty,
  customEndCurves: [],
  useAddictiveProperties: 0,
  addictiveVectorProperties: [],
  useColorTexture: 0,
  colorTextureName: '',
};
const additiveJson = JSON.stringify({
  schemaVersion: 1,
  effect: 'wpn_overlay',
  materials: { '-4740962536615923021': 'M_overlay' },
  data: { m_Script: { m_FileID: 1, m_PathID: '__SCRIPT__' }, data: additiveData },
})
  .replace('"__MATERIAL__"', '-4740962536615923021')
  .replace('"__SCRIPT__"', '5259139620705394962');
const additivePreset = {
  schemaVersion: 1,
  effect: 'wpn_overlay',
  materials: {
    M_overlay: {
      shader: 'HGRP/Effect/VFXAdvance',
      textures: { _MainTex: 'T_mask.png' },
      floats: { _DisableVertColor: 0, _TintColorAlpha: 3.94 },
      ints: {},
      colors: {},
      keywords: ['_USE_CUT_OFF'],
    },
  },
};
const setParamsJson =
  '{"schemaVersion":1,"effect":"dither","materials":{},' +
  '"data":{"m_Script":{"m_FileID":1,"m_PathID":-1791424526969735750},"data":{}}}';

function exportFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vfx-entity-'));
  const vfxSrc = path.join(root, 'src');
  fs.mkdirSync(path.join(vfxSrc, 'entity'), { recursive: true });
  fs.mkdirSync(path.join(vfxSrc, 'textures'));
  fs.writeFileSync(path.join(vfxSrc, 'textures', 'T_mask.png'), 'png');
  const write = (file, text) => fs.writeFileSync(path.join(vfxSrc, file), text);
  write('entity/wpn_appear.json', dissolveJson);
  write('entity/wpn_overlay.json', additiveJson);
  write('entity/wpn_overlay.preset.json', JSON.stringify(additivePreset));
  write('entity/dither.json', setParamsJson);
  const entry = (name) => ({
    file: `entity/${name}.json`,
    preset: `entity/${name}.preset.json`,
    usedBy: ['laevat'],
  });
  const index = {
    entity: {
      wpn_appear: entry('wpn_appear'),
      wpn_overlay: entry('wpn_overlay'),
      dither: entry('dither'),
    },
  };
  return {
    root,
    vfxSrc,
    vfxOut: path.join(root, 'out'),
    index,
    texSrc: path.join(vfxSrc, 'textures'),
  };
}

describe('bakeCurve', () => {
  it('collapses a missing, empty or flat curve to a constant', () => {
    assert.deepEqual(bakeCurve(undefined), { kind: 'const', value: 0 });
    assert.deepEqual(bakeCurve(empty), { kind: 'const', value: 0 });
    assert.deepEqual(bakeCurve(curve(key(0, 0.4, 0))), { kind: 'const', value: 0.4 });
    assert.deepEqual(bakeCurve(curve(key(0, 1, 0), key(1, 1, 0))), { kind: 'const', value: 1 });
  });

  it('samples a varying curve over the schedule', () => {
    const baked = bakeCurve(curve(key(0, 0, 1), key(1, 1, 1)));
    assert.equal(baked.kind, 'curve');
    assert.equal(baked.samples.length, 64);
    assert.equal(baked.samples[0], 0);
    assert.equal(baked.samples[63], 1);
    assert.equal(baked.scale, 1);
  });
});

describe('customCurve', () => {
  it('keeps a Range property its limits and drops a Color one into the report', () => {
    const unsupported = [];
    const range = customCurve(additiveData.customCurves[0], unsupported);
    assert.equal(range.kind, 'float');
    assert.deepEqual(range.range, [0, 2]);
    assert.equal(customCurve(additiveData.customCurves[1], unsupported), null);
    assert.deepEqual(unsupported, ['customCurve _Tint (property type 0)']);
  });

  it('turns a Texture property into its _ST curves', () => {
    const c = curve(key(0, 1, 0));
    const st = customCurve(
      {
        propertyName: '_MaskTex',
        propertyType: 4,
        curveX: { curve: c },
        curveY: { curve: c },
        curveZ: { curve: empty },
        curveW: { curve: empty },
      },
      [],
    );
    assert.equal(st.kind, 'textureST');
    assert.deepEqual(
      st.curves.map((x) => x.value),
      [1, 1, 0, 0],
    );
  });
});

describe('cookEntityVfx', () => {
  it('cooks the dissolve and additive kinds and reports the rest', () => {
    const fixture = exportFixture();
    try {
      const stats = createEntityStats();
      const textures = cookEntityVfx({ ...fixture, stats });
      assert.deepEqual(stats.kinds, { dissolve: 1, additive: 1 });
      assert.deepEqual(stats.unsupportedKinds, { setParams: ['dither'] });
      assert.deepEqual([...textures], ['T_mask.png']);

      const read = (file) =>
        JSON.parse(fs.readFileSync(path.join(fixture.vfxOut, 'entity', file), 'utf8'));
      const dissolve = read('wpn_appear.entity.json').effect;
      assert.equal(dissolve.kind, 'dissolve');
      assert.equal(dissolve.loop, true);
      assert.equal(dissolve.duration, 0.6);
      assert.deepEqual(dissolve.cutoff, {
        autoBounds: true,
        absoluteBounds: 3,
        localDirection: true,
        direction: [-0.5, 1.15, 0],
      });
      assert.deepEqual(dissolve.emissiveColor, [766.9961, 766.9961, 766.9961, 1]);
      assert.equal(dissolve.dissolveTexture, null);
      assert.equal(dissolve.start.cutoff.kind, 'curve');
      assert.deepEqual(dissolve.loopCurves.dissolve, { kind: 'const', value: 0 });
      assert.match(dissolve.unsupported[0], /^dissolveTexture/);

      const additive = read('wpn_overlay.entity.json').effect;
      assert.equal(additive.kind, 'additive');
      assert.equal(additive.material, 'M_overlay');
      assert.equal(additive.preset, 'wpn_overlay.preset.json');
      assert.equal(additive.vertColorFromPreset, true);
      assert.equal(additive.cutoff, null);
      assert.deepEqual(additive.start.dissolve, { kind: 'const', value: 1 });
      assert.equal(additive.start.custom.length, 1);
      assert.equal(
        read('wpn_overlay.preset.json').materials.M_overlay.shader,
        'HGRP/Effect/VFXAdvance',
      );
      assert.ok(!fs.existsSync(path.join(fixture.vfxOut, 'entity', 'dither.entity.json')));
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it('cooks only the named effects', () => {
    const fixture = exportFixture();
    try {
      const stats = createEntityStats();
      cookEntityVfx({ ...fixture, names: ['wpn_appear'], stats });
      assert.deepEqual(fs.readdirSync(path.join(fixture.vfxOut, 'entity')), [
        'wpn_appear.entity.json',
      ]);
    } finally {
      fs.rmSync(fixture.root, { recursive: true, force: true });
    }
  });
});
