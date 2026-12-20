import { Button, Text } from '@radix-ui/themes';
import { RotateCcw } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  hgrpCharacterName,
  hgrpContent,
  HGRPStageCharacter,
} from '../../../stages/hgrp/characters';
import {
  resetCharacterPhysics,
  setCharacterGain,
  setCharacterPhysique,
} from '../../../stages/hgrp/physics';
import { EntityBlackboardComponent } from '@ecs/components/combat/EntityBlackboardComponent';
import { hgrpHasPotentialEffects } from '@hgrp/prefabs/displayEffects';
import { HGRP_FACE_SLOT, type HGRPWardrobe } from '@hgrp/prefabs/dress';
import { hgrpWeaponsFor } from '@hgrp/prefabs/weapon';
import {
  HGRP_GAIN_PARAMS,
  HGRP_PHYSIQUE_PARAMS,
  type HGRPGain,
  hgrpGain,
  type HGRPPhysique,
  hgrpPhysique,
} from '@hgrp/physique/physique';
import {
  applyHGRPPlacement,
  collectHGRPMaterials,
  ensureCharacterBaseline,
  exportCharacterOverrides,
  hasMaterialOverrides,
  hgrpMaterialTunables,
  hgrpRefreshPermutation,
  hgrpStage,
  importCharacterOverrides,
  isHGRPDressed,
  notifyInspectorChange,
  resetCharacterOverrides,
  resetHGRPPlacement,
  restoreCharacterClothes,
  saveCharacterOverrides,
  selectBodyPart,
  selectCharacterWeapon,
  setCharacterMaxPotential,
  setCharacterWeaponRefined,
  setHGRPWeaponVisible,
  wearCharacterItems,
} from '../store';
import {
  WARDROBE_BODY_PART_SLOTS,
  WARDROBE_HEAD_SLOTS,
  wardrobeBySource,
  wardrobeGroupName,
  wardrobeSlotName,
  wardrobeSlots,
  wardrobeSourceName,
} from '../wardrobeNames';
import { isHGRPWardrobePending } from '../../../stages/hgrp/wardrobe';
import { WardrobeFields } from '../../workbench/Wardrobe';
import {
  ColorField,
  LazyAccordion,
  SectionDefinition,
  SelectField,
  SliderField,
  SwitchField,
} from './ControlFields';
import { hgrpGatedLayers } from '@hgrp/render/material/shadingState';
import { gameText } from '../../i18n/text';
import { CharacterLightFields, LightRigFields, lightRigBadge } from './LightRigFields';
import { ParamFields } from './ParamFields';
import { useMessages } from './messages';
import {
  type MaterialSection,
  MaterialList,
  OverrideActions,
  PlacementFields,
  SubjectBadge,
} from '../../workbench/CharacterFields';
import { useText, useWorkbench } from './hooks';

const WARDROBE_TEXT = {
  title: { zh: '衣柜', en: 'Wardrobe' },
  everything: { zh: '全部换成', en: 'Everything from' },
  restore: { zh: '恢复原样', en: 'Restore original' },
  bodyParts: {
    zh: '素体部位（这个体型的所有角色共用）',
    en: 'Body parts (shared by every character of this build)',
  },
  bodyPartsIdle: {
    zh: '换过装、站上素体后才能选',
    en: 'Change its clothes first: it is not on the base body yet',
  },
  bodyOwn: { zh: '素体自带', en: "The body's own" },
};

// A body part's value for the body's own: no item is named so
const BODY_OWN = '-';

interface BodyPartFieldsProps {
  wardrobe: HGRPWardrobe;
}

/** What the base body is where its wearer has nothing on, chosen for everyone on that body. */
function BodyPartFields({ wardrobe }: BodyPartFieldsProps) {
  const tx = useText();
  const { bodyId, parts, catalog, dressed } = wardrobe;
  const slots = WARDROBE_BODY_PART_SLOTS.filter((slot) =>
    catalog.some((entry) => entry.slot === slot),
  );
  if (bodyId === undefined || slots.length === 0) return null;
  return (
    <div className="hgrp-section-stack">
      <span className="hgrp-field-label-muted">{tx(WARDROBE_TEXT.bodyParts)}</span>
      {dressed ? (
        slots.map((slot) => (
          <SelectField
            key={slot}
            label={tx(wardrobeSlotName(slot))}
            value={parts[slot] ?? BODY_OWN}
            options={[
              { value: BODY_OWN, label: tx(WARDROBE_TEXT.bodyOwn) },
              ...catalog
                .filter((entry) => entry.slot === slot)
                .map(({ id, source }) => ({
                  value: id,
                  label: tx(wardrobeSourceName(source)),
                  group: tx(wardrobeGroupName(source)),
                })),
            ]}
            onValueChange={(item) =>
              void selectBodyPart(bodyId, slot, item === BODY_OWN ? '' : item)
            }
          />
        ))
      ) : (
        <Text size="1" color="gray">
          {tx(WARDROBE_TEXT.bodyPartsIdle)}
        </Text>
      )}
    </div>
  );
}

// The character blackboard values the user switches, where a character holds them: values its
// skills branch on that come from stats the asset set does not carry
const BLACKBOARD_SWITCHES = { EntityBB_wisd_greater_will: 'wisdGreaterWill' } as const;

interface CharacterInspectorProps {
  character: HGRPStageCharacter;
}

function CharacterInspector({ character }: CharacterInspectorProps) {
  const [, setTick] = useState(0);
  const bump = () => setTick((n) => n + 1);
  const m = useMessages();
  const t = m.character;
  const tx = useText();

  const materials = useMemo(() => collectHGRPMaterials(character.assetId), [character.assetId]);
  const pristine = useMemo(
    () => ensureCharacterBaseline(character, materials),
    [character, materials],
  );
  const gatedLayers = useMemo(() => hgrpGatedLayers(materials), [materials]);

  const tunableMaterials = materials.filter((material) => {
    const initial = hgrpMaterialTunables(material);
    return initial.floats.length > 0 || initial.colors.length > 0;
  });

  const materialSections: MaterialSection[] = tunableMaterials.map((material) => ({
    id: material.materialKey,
    name: material.materialName,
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
    ...(character.lights > 0
      ? [
          {
            id: `${character.assetId}:lights`,
            title: m.stage.characterLights,
            render: () => <CharacterLightFields character={character} />,
          },
        ]
      : []),
    {
      id: `${character.assetId}:transform`,
      title: t.placement,
      render: () => (
        <PlacementFields
          placement={{
            offset: [character.offset.x, character.offset.y, character.offset.z],
            rotation: [character.rotation.x, character.rotation.y, character.rotation.z],
            scale: character.scale,
          }}
          onChange={({ offset, rotation, scale }) => {
            if (offset) [character.offset.x, character.offset.y, character.offset.z] = offset;
            if (rotation) {
              [character.rotation.x, character.rotation.y, character.rotation.z] = rotation;
            }
            if (scale !== undefined) character.scale = scale;
            applyHGRPPlacement(character);
            bump();
          }}
          onReset={() => {
            resetHGRPPlacement(character);
            bump();
          }}
        >
          {character.weapon && (
            <SwitchField
              label={t.showWeapon}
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
              label={t.weapon(character.weapon.type)}
              value={character.weapon.id ?? ''}
              options={hgrpWeaponsFor(hgrpContent(), character).map((weapon) => {
                const name = `${'★'.repeat(weapon.rarity)} ${tx(gameText(weapon.name))}`;
                return {
                  value: weapon.id,
                  label:
                    weapon.id === character.weapon?.signatureId
                      ? t.signature(name)
                      : weapon.id === character.weapon?.defaultId
                        ? t.defaultWeapon(name)
                        : name,
                };
              })}
              onValueChange={(next) => {
                void selectCharacterWeapon(character, next).then(bump);
              }}
            />
          )}
          {Object.entries(BLACKBOARD_SWITCHES).map(([key, label]) => {
            const board = character.entity?.tryGetComponent(EntityBlackboardComponent);
            const value = board?.values.get(key);
            if (!board || value === undefined) return null;
            return (
              <SwitchField
                key={key}
                label={t[label]}
                checked={value >= 0.5}
                onCheckedChange={(next) => {
                  board.values.set(key, next ? 1 : 0);
                  bump();
                }}
              />
            );
          })}
          {character.weapon &&
            hgrpContent().weapons.find((weapon) => weapon.id === character.weapon?.id)?.refined && (
              <SwitchField
                label={t.maxRefinement}
                checked={character.weapon.refined}
                onCheckedChange={(next) => {
                  void setCharacterWeaponRefined(character, next).then(bump);
                }}
              />
            )}
        </PlacementFields>
      ),
    },
    {
      id: `${character.assetId}:physics`,
      title: t.physics,
      badge:
        Object.keys(character.physiqueOverrides).length +
          Object.keys(character.gainOverrides).length >
        0
          ? t.overrides
          : undefined,
      render: () => (
        <div className="hgrp-section-stack">
          <Text size="1" color="gray">
            {t.physique}
          </Text>
          <div className="hgrp-field-list">
            <ParamFields
              schema={HGRP_PHYSIQUE_PARAMS}
              values={hgrpPhysique(character)}
              labels={t.physiqueFields}
              onChange={(name, value) => {
                setCharacterPhysique(character, name as keyof HGRPPhysique, value as number);
                bump();
              }}
            />
          </div>
          <Text size="1" color="gray">
            {t.gain}
          </Text>
          <div className="hgrp-field-list">
            <ParamFields
              schema={HGRP_GAIN_PARAMS}
              values={hgrpGain(character)}
              labels={t.gainFields}
              onChange={(name, value) => {
                setCharacterGain(character, name as keyof HGRPGain, value as number);
                bump();
              }}
            />
          </div>
          <Button
            size="1"
            variant="soft"
            color="gray"
            onClick={() => {
              resetCharacterPhysics(character);
              bump();
            }}
          >
            <RotateCcw size={12} />
            {t.resetPhysics}
          </Button>
        </div>
      ),
    },
  ];

  const wardrobe = character.wardrobe;
  if (wardrobe && wardrobe.catalog.length > 0) {
    const picked = wardrobeBySource(wardrobe);
    const sourceOf = new Map(wardrobe.catalog.map(({ id, source }) => [id, source]));
    subSections.push({
      id: `${character.assetId}:wardrobe`,
      title: tx(WARDROBE_TEXT.title),
      render: () => (
        <div className="hgrp-section-stack">
          <WardrobeFields
            sources={picked.sources.map(({ id }) => ({
              id,
              label: tx(wardrobeSourceName(id)),
              group: tx(wardrobeGroupName(id)),
            }))}
            catalog={picked.catalog}
            keptSlots={WARDROBE_HEAD_SLOTS}
            // A character with a face of its own shows that where no other is chosen
            filledSlots={HGRP_FACE_SLOT in wardrobe.own ? [HGRP_FACE_SLOT] : []}
            outfit={wardrobe.outfit}
            own={wardrobe.own}
            wholeName={tx(WARDROBE_TEXT.everything)}
            pending={isHGRPWardrobePending(character)}
            slots={wardrobeSlots(wardrobe.catalog.map((entry) => entry.slot))}
            slotName={(slot) => tx(wardrobeSlotName(slot))}
            itemName={({ id }) => tx(wardrobeSourceName(sourceOf.get(id)!))}
            onWear={(change) => void wearCharacterItems(character, change, bump)}
          />
          <BodyPartFields wardrobe={wardrobe} />
          <Button
            size="1"
            variant="soft"
            color="gray"
            disabled={!isHGRPDressed(character)}
            onClick={() => {
              restoreCharacterClothes(character);
              bump();
            }}
          >
            <RotateCcw size={12} />
            {tx(WARDROBE_TEXT.restore)}
          </Button>
        </div>
      ),
    });
  }

  if (materials.length > 0) {
    subSections.push({
      id: `${character.assetId}:materials`,
      title: t.materials(materials.length),
      badge: hasMaterialOverrides(pristine, materials) ? t.overrides : undefined,
      defaultOpen: true,
      render: () => (
        <div className="hgrp-section-stack">
          <OverrideActions
            onSave={() => {
              saveCharacterOverrides(character, materials);
              bump();
            }}
            onExport={() => exportCharacterOverrides(character, materials)}
            onImport={() => importCharacterOverrides(materials, bump)}
            onReset={() => {
              resetCharacterOverrides(character, materials, pristine);
              bump();
            }}
          />

          {(gatedLayers.some(([flag]) => flag === 'maxPotential') ||
            hgrpHasPotentialEffects(character)) && (
            <SwitchField
              label={t.maxPotential}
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
                label={t.layer(flag)}
                checked={layers.every((layer) => layer.enabled)}
                onCheckedChange={(next) => {
                  for (const layer of layers) layer.enabled = next;
                  bump();
                }}
              />
            ))}

          <MaterialList materials={materialSections} />
        </div>
      ),
    });
  }

  return <LazyAccordion sections={subSections} />;
}

export function CharacterTab() {
  const subjectId = useWorkbench((state) => state.subjectId);
  const subjectName = useWorkbench((state) => state.subjectName);
  // Subscribed for re-renders only: the tab reads the stage and the materials directly
  useWorkbench((state) => state.characters);
  useWorkbench((state) => state.materialEdits);
  const messages = useMessages();
  const t = messages.character;
  const tx = useText();
  const loadedCharacters = hgrpStage.characters.filter((c) => Boolean(c.entity));

  if (loadedCharacters.length === 0) {
    return <div className="hgrp-readout-pill">{t.none}</div>;
  }

  const characterSections: SectionDefinition[] = loadedCharacters.map((character) => {
    const materials = collectHGRPMaterials(character.assetId);
    const pristine = ensureCharacterBaseline(character, materials);
    const modified = hasMaterialOverrides(pristine, materials);
    const isFocused = character.assetId === subjectId;
    return {
      id: character.assetId,
      title: tx(hgrpCharacterName(character)),
      badge: modified ? t.overrides : isFocused ? t.focused : undefined,
      defaultOpen: isFocused || loadedCharacters.length === 1,
      render: () => <CharacterInspector character={character} />,
    };
  });
  const sections: SectionDefinition[] = [
    {
      id: 'light-rig',
      title: messages.stage.lightRigShared,
      badge: lightRigBadge(),
      render: () => <LightRigFields />,
    },
    ...characterSections,
  ];

  return (
    <div className="hgrp-section-stack">
      {subjectName && <SubjectBadge name={tx(subjectName)} />}
      <LazyAccordion sections={sections} />
    </div>
  );
}
