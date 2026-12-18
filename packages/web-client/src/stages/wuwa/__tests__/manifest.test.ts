import { describe, expect, it } from 'vitest';
import { isWuwaAsset, wuwaAssetUrl, wuwaCharacters } from '../manifest';

describe('wuwa manifest', () => {
  it('takes the cooked contract files and nothing of the export side', () => {
    expect(isWuwaAsset('Changli/Changli.glb')).toBe(true);
    expect(isWuwaAsset('Changli/materials.json')).toBe(true);
    expect(isWuwaAsset('_materials/M_Char_Com.json')).toBe(true);
    expect(isWuwaAsset('_textures/Aki/Character/T_Face_D.ktx2')).toBe(true);
    expect(isWuwaAsset('Changli/preset.json')).toBe(false);
    expect(isWuwaAsset('Changli/textures/T_Face_D.png')).toBe(false);
    expect(isWuwaAsset('characters.json')).toBe(false);
  });

  it('pairs each character with its materials and resolves shared paths', () => {
    const manifest = {
      files: {
        'B/B.glb': '/a/B/B.glb',
        'A/A.glb': '/a/A/A.glb',
        'A/materials.json': '/a/A/materials.json',
        '_textures/x.ktx2': '/a/_textures/x.ktx2',
      },
    };
    const url = 'http://host/assets/index.json';
    expect(wuwaCharacters(manifest, url)).toEqual([
      { id: 'A', model: 'http://host/a/A/A.glb', materials: 'http://host/a/A/materials.json' },
      { id: 'B', model: 'http://host/a/B/B.glb', materials: undefined },
    ]);
    expect(wuwaAssetUrl(manifest, url, '_textures/x.ktx2')).toBe('http://host/a/_textures/x.ktx2');
    expect(wuwaAssetUrl(manifest, url, '_textures/y.ktx2')).toBeUndefined();
  });
});
