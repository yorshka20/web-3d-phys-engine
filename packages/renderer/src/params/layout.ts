import type { ParamDefinition, ParamSchema } from './schema';

// A parameter block as a WGSL uniform struct: each field at its host-shareable alignment, the
// struct rounded to 16. The packer and the WGSL come from the same layout, so they cannot
// disagree.

interface Packing {
  align: number;
  size: number;
  wgsl: string;
}

const VEC4 = 16;

function packing(name: string, definition: ParamDefinition): Packing {
  switch (definition.type) {
    case 'f32':
      return { align: 4, size: 4, wgsl: 'f32' };
    // `bool` is not host-shareable: a 0 / 1 i32. An enum is its option's index
    case 'i32':
    case 'bool':
    case 'enum':
      return { align: 4, size: 4, wgsl: 'i32' };
    case 'vec2':
    case 'range':
      return { align: 8, size: 8, wgsl: 'vec2<f32>' };
    case 'vec3':
    case 'color':
      return { align: 16, size: 12, wgsl: 'vec3<f32>' };
    case 'vec4':
      return { align: 16, size: 16, wgsl: 'vec4<f32>' };
    // The colours as vec4 (w 1), then how many are set (the `<name>_count` member)
    case 'palette':
      return {
        align: 16,
        size: VEC4 * definition.max,
        wgsl: `array<vec4<f32>, ${definition.max}>`,
      };
    default:
      throw new Error(
        `Param '${name}' declares type '${(definition as { type: string }).type}', which a ` +
          `uniform block cannot hold`,
      );
  }
}

export interface ParamLayoutMember {
  // The WGSL member's name: the field's, or `<field>_count` for a palette's length
  name: string;
  wgsl: string;
  byteOffset: number;
}

export interface ParamLayoutField {
  name: string;
  definition: ParamDefinition;
  byteOffset: number;
  // A palette's length, after the colours
  countOffset?: number;
}

export interface ParamLayout {
  fields: ParamLayoutField[];
  members: ParamLayoutMember[];
  byteSize: number;
}

/** Where each field of `schema` sits in its uniform struct. */
export function paramLayout(schema: ParamSchema | undefined): ParamLayout {
  const fields: ParamLayoutField[] = [];
  const members: ParamLayoutMember[] = [];
  let offset = 0;
  for (const [name, definition] of Object.entries(schema ?? {})) {
    const spec = packing(name, definition);
    offset = alignTo(offset, spec.align);
    const field: ParamLayoutField = { name, definition, byteOffset: offset };
    members.push({ name, wgsl: spec.wgsl, byteOffset: offset });
    offset += spec.size;
    if (definition.type === 'palette') {
      field.countOffset = offset;
      members.push({ name: `${name}_count`, wgsl: 'i32', byteOffset: offset });
      offset += 4;
    }
    fields.push(field);
  }
  // A uniform binding may not be empty
  return { fields, members, byteSize: Math.max(alignTo(offset, VEC4), VEC4) };
}

/**
 * Packs `values` (a field left out takes its declared default) into `out`, or a new buffer of
 * the layout's size.
 */
export function packParams(
  layout: ParamLayout,
  values: Readonly<Record<string, unknown>> = {},
  out: ArrayBuffer = new ArrayBuffer(layout.byteSize),
): ArrayBuffer {
  const floats = new Float32Array(out, 0, layout.byteSize / 4);
  const ints = new Int32Array(out, 0, layout.byteSize / 4);
  floats.fill(0);
  for (const { name, definition, byteOffset, countOffset } of layout.fields) {
    const value = values[name] ?? definition.default;
    const index = byteOffset / 4;
    switch (definition.type) {
      case 'f32':
        floats[index] = Number(value);
        break;
      case 'i32':
        ints[index] = Number(value) | 0;
        break;
      case 'bool':
        ints[index] = value ? 1 : 0;
        break;
      case 'enum':
        ints[index] = Math.max(definition.options.indexOf(value as string), 0);
        break;
      case 'palette': {
        const colors = (value as readonly (readonly number[])[]).slice(0, definition.max);
        colors.forEach((color, i) => floats.set([color[0], color[1], color[2], 1], index + 4 * i));
        ints[countOffset! / 4] = colors.length;
        break;
      }
      default: {
        const components = value as readonly number[];
        const count = { vec2: 2, range: 2, vec3: 3, color: 3, vec4: 4 }[definition.type];
        for (let i = 0; i < count; i++) floats[index + i] = Number(components[i] ?? 0);
      }
    }
  }
  return out;
}

/** The layout as a WGSL struct named `structName`: member names are the field names. */
export function paramStructWGSL(structName: string, layout: ParamLayout): string {
  const members = layout.members.map((member) => `    ${member.name}: ${member.wgsl},`);
  // WGSL has no empty struct; the block's minimum size is padding
  if (members.length === 0) members.push('    _pad: vec4<f32>,');
  return [`struct ${structName} {`, ...members, '}'].join('\n');
}

function alignTo(value: number, alignment: number): number {
  return Math.ceil(value / alignment) * alignment;
}
