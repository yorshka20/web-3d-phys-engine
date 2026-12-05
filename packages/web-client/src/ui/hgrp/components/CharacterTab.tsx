import { Badge, Button, TextField } from '@radix-ui/themes';
import { Download, RotateCcw, Save, Search, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  hgrpCharacterName,
  HGRPStageCharacter,
  hgrpWeaponsFor,
} from '../../../stages/hgrp/characters';
import { hgrpHasPotentialEffects } from '../../../stages/hgrp/displayEffects';
import {
  applyHGRPPlacement,
  collectHGRPMaterials,
  ensureCharacterBaseline,
  exportCharacterOverrides,
  groupCharacterGatedLayers,
  hasMaterialOverrides,
  hgrpMaterialTunables,
  hgrpRefreshPermutation,
  hgrpStage,
  importCharacterOverrides,
  notifyInspectorChange,
  resetCharacterOverrides,
  resetHGRPPlacement,
  saveCharacterOverrides,
  selectCharacterWeapon,
  setCharacterMaxPotential,
  setCharacterWeaponRefined,
  setHGRPWeaponVisible,
  useWorkbench,
} from '../store';
import {
  ColorField,
  LazyAccordion,
  SectionDefinition,
  SelectField,
  SliderField,
  SwitchField,
  Vec3Field,
} from './ControlFields';

interface CharacterInspectorProps {
  character: HGRPStageCharacter;
}

function CharacterInspector({ character }: CharacterInspectorProps) {
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const [materialFilter, setMaterialFilter] = useState('');

  const materials = useMemo(() => collectHGRPMaterials(character.assetId), [character.assetId]);
  const pristine = useMemo(
    () => ensureCharacterBaseline(character, materials),
    [character, materials],
  );
  const gatedLayers = useMemo(() => groupCharacterGatedLayers(materials), [materials]);

  const normalizedFilter = materialFilter.trim().toLowerCase();
  const visibleMaterials = materials.filter((material) => {
    const initial = hgrpMaterialTunables(material);
    if (initial.floats.length === 0 && initial.colors.length === 0) return false;
    if (!normalizedFilter) return true;
    return material.materialName.toLowerCase().includes(normalizedFilter);
  });

  const materialSections: SectionDefinition[] = visibleMaterials.map((material) => ({
    id: material.materialKey,
    title: `${material.materialName} · ${material.variant.replace('CharacterNPR', 'NPR')}`,
    render: () => {
      const { floats: allFloats, colors: colorDefs } = hgrpMaterialTunables(material);
      const gateDefs = allFloats.filter((def) => def.gate);
      const floatDefs = allFloats.filter((def) => !def.gate);

      return (
        <div className="hgrp-field-list">
          {gateDefs.map((def) => {
            const checked = (material.floats[def.key] ?? def.default) >= 0.5;
            return (
              <SwitchField
                key={def.key}
                label={def.key.slice(1)}
                checked={checked}
                onCheckedChange={(next) => {
                  material.floats[def.key] = next ? 1 : 0;
                  hgrpRefreshPermutation(material);
                  bump();
                }}
              />
            );
          })}

          {floatDefs.map((def) => (
            <SliderField
              key={def.key}
              label={def.key.slice(1)}
              value={material.floats[def.key] ?? def.default}
              min={def.min}
              max={def.max}
              step={def.step}
              onChange={(next) => {
                material.floats[def.key] = next;
                bump();
              }}
            />
          ))}

          {colorDefs.map((def) => (
            <ColorField
              key={def.key}
              label={def.key.slice(1)}
              value={material.colors[def.key] ?? def.default}
              hasAlpha
              onChange={(next) => {
                material.colors[def.key] = [next[0], next[1], next[2], next[3] ?? 1];
                bump();
              }}
            />
          ))}
        </div>
      );
    },
  }));

  const subSections: SectionDefinition[] = [
    {
      id: `${character.assetId}:transform`,
      title: 'Placement & weapon',
      render: () => (
        <div className="hgrp-field-list">
          {character.weapon && (
            <SwitchField
              label="Show weapon"
              checked={character.weaponVisible}
              onCheckedChange={(next) => {
                setHGRPWeaponVisible(character, next);
                notifyInspectorChange();
                bump();
              }}
            />
          )}
          {character.weapon && (
            <SelectField
              label={`Weapon (${character.weapon.type})`}
              value={character.weapon.id ?? ''}
              options={hgrpWeaponsFor(character).map((weapon) => ({
                value: weapon.id,
                label:
                  `${'★'.repeat(weapon.rarity)} ${weapon.name.en}` +
                  (weapon.id === character.weapon?.signatureId
                    ? ' (signature)'
                    : weapon.id === character.weapon?.defaultId
                      ? ' (default)'
                      : ''),
              }))}
              onValueChange={(next) => {
                void selectCharacterWeapon(character, next).then(bump);
              }}
            />
          )}
          {character.weapon &&
            hgrpStage.weapons.find((weapon) => weapon.id === character.weapon?.id)?.refinedUrl && (
              <SwitchField
                label="Max refinement"
                checked={character.weapon.refined}
                onCheckedChange={(next) => {
                  void setCharacterWeaponRefined(character, next).then(bump);
                }}
              />
            )}
          <Vec3Field
            label="Offset (m)"
            value={[character.offset.x, character.offset.y, character.offset.z]}
            step={0.05}
            onChange={([x, y, z]) => {
              character.offset.x = x;
              character.offset.y = y;
              character.offset.z = z;
              applyHGRPPlacement(character);
              bump();
            }}
          />
          <Vec3Field
            label="Rotation (deg)"
            value={[character.rotation.x, character.rotation.y, character.rotation.z]}
            min={-180}
            max={180}
            step={1}
            onChange={([x, y, z]) => {
              character.rotation.x = x;
              character.rotation.y = y;
              character.rotation.z = z;
              applyHGRPPlacement(character);
              bump();
            }}
          />
          <SliderField
            label="Scale"
            value={character.scale}
            min={0.1}
            max={10}
            step={0.05}
            onChange={(next) => {
              character.scale = next;
              applyHGRPPlacement(character);
              bump();
            }}
          />
          <div className="hgrp-action-grid">
            <Button
              size="1"
              variant="soft"
              color="gray"
              onClick={() => {
                resetHGRPPlacement(character);
                bump();
              }}
            >
              <RotateCcw size={12} />
              Reset placement
            </Button>
          </div>
        </div>
      ),
    },
  ];

  if (materials.length > 0) {
    subSections.push({
      id: `${character.assetId}:materials`,
      title: `Materials (${materials.length})`,
      badge: hasMaterialOverrides(pristine, materials) ? 'OVERRIDES' : undefined,
      defaultOpen: true,
      render: () => (
        <div className="hgrp-section-stack">
          <div className="hgrp-action-grid">
            <Button
              size="1"
              variant="soft"
              onClick={() => {
                saveCharacterOverrides(character, materials);
                bump();
              }}
            >
              <Save size={12} />
              Save
            </Button>
            <Button
              size="1"
              variant="soft"
              color="gray"
              onClick={() => exportCharacterOverrides(character, materials)}
            >
              <Download size={12} />
              Export
            </Button>
            <Button
              size="1"
              variant="soft"
              color="gray"
              onClick={() => importCharacterOverrides(materials, bump)}
            >
              <Upload size={12} />
              Import
            </Button>
            <Button
              size="1"
              variant="soft"
              color="red"
              onClick={() => {
                resetCharacterOverrides(character, materials, pristine);
                bump();
              }}
            >
              <RotateCcw size={12} />
              Reset
            </Button>
          </div>

          {(gatedLayers.some(([flag]) => flag === 'maxPotential') ||
            hgrpHasPotentialEffects(character)) && (
            <SwitchField
              label="Max potential"
              checked={character.maxPotential}
              onCheckedChange={(next) => {
                void setCharacterMaxPotential(character, next).then(bump);
              }}
            />
          )}
          {gatedLayers
            .filter(([flag]) => flag !== 'maxPotential')
            .map(([flag, layers]) => (
              <SwitchField
                key={flag}
                label={`Layer: ${flag}`}
                checked={layers.every((layer) => layer.enabled)}
                onCheckedChange={(next) => {
                  for (const layer of layers) layer.enabled = next;
                  bump();
                }}
              />
            ))}

          <TextField.Root
            size="1"
            placeholder="Filter materials…"
            value={materialFilter}
            onChange={(event) => setMaterialFilter(event.target.value)}
          >
            <TextField.Slot>
              <Search size={12} />
            </TextField.Slot>
          </TextField.Root>

          <LazyAccordion sections={materialSections} />
        </div>
      ),
    });
  }

  return <LazyAccordion sections={subSections} />;
}

export function CharacterTab() {
  const subjectId = useWorkbench((state) => state.subjectId);
  const subjectLabel = useWorkbench((state) => state.subjectLabel);
  // Subscribed for re-renders only: the tab reads the stage and the materials directly
  useWorkbench((state) => state.characters);
  useWorkbench((state) => state.materialEdits);
  const loadedCharacters = hgrpStage.characters.filter((c) => Boolean(c.entity));

  if (loadedCharacters.length === 0) {
    return (
      <div className="hgrp-readout-pill">
        No characters loaded yet. Enable one from the left Roster panel.
      </div>
    );
  }

  const sections: SectionDefinition[] = loadedCharacters.map((character) => {
    const materials = collectHGRPMaterials(character.assetId);
    const pristine = ensureCharacterBaseline(character, materials);
    const modified = hasMaterialOverrides(pristine, materials);
    const isFocused = character.assetId === subjectId;
    return {
      id: character.assetId,
      title: hgrpCharacterName(character),
      badge: modified ? 'OVERRIDES' : isFocused ? 'FOCUSED' : undefined,
      defaultOpen: isFocused || loadedCharacters.length === 1,
      render: () => <CharacterInspector character={character} />,
    };
  });

  return (
    <div className="hgrp-section-stack">
      {subjectLabel && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className="hgrp-field-label-muted">Active subject:</span>
          <Badge size="1" color="amber" variant="soft">
            {subjectLabel}
          </Badge>
        </div>
      )}
      <LazyAccordion sections={sections} />
    </div>
  );
}
