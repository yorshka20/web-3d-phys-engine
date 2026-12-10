// A parameter block declared once: what each field is, its default, its range and the key of its
// label. From the declaration come the block's values (paramDefaults / withParamDefaults), its
// GPU layout, packer and WGSL struct when a shader reads it (layout.ts), and its controls in a
// user interface (which reads the same fields). A block's field order is its declaration order.

export type Rgb = readonly [number, number, number];

interface ParamBase {
  // The key a user interface looks the field's label up by; the field's own name when absent
  label?: string;
  description?: string;
  // 'release': a change costs enough (a rebuild) that a control applies it only once the user
  // lets go, not at every value passed while dragging
  commit?: 'release';
}

export interface ScalarParam extends ParamBase {
  type: 'f32' | 'i32';
  default: number;
  min?: number;
  max?: number;
  step?: number;
}

export interface BoolParam extends ParamBase {
  type: 'bool';
  default: boolean;
}

export interface VectorParam extends ParamBase {
  type: 'vec2' | 'vec3' | 'vec4';
  default: readonly number[];
  min?: number;
  max?: number;
  step?: number;
}

/** A linear RGB colour. */
export interface ColorParam extends ParamBase {
  type: 'color';
  default: Rgb;
}

/** An interval [low, high] within [min, max]: what something is drawn at random from. */
export interface RangeParam extends ParamBase {
  type: 'range';
  default: readonly [number, number];
  min: number;
  max: number;
  step?: number;
}

/** One of a fixed list of names; a shader sees its index. */
export interface EnumParam<O extends string = string> extends ParamBase {
  type: 'enum';
  options: readonly O[];
  default: O;
}

/** Up to `max` linear RGB colours; a shader sees them and how many there are. */
export interface PaletteParam extends ParamBase {
  type: 'palette';
  default: readonly Rgb[];
  max: number;
}

export type ParamDefinition =
  | ScalarParam
  | BoolParam
  | VectorParam
  | ColorParam
  | RangeParam
  | EnumParam
  | PaletteParam;

export type ParamSchema = Readonly<Record<string, ParamDefinition>>;

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

export type ParamValue<D extends ParamDefinition> = D extends ScalarParam
  ? number
  : D extends BoolParam
    ? boolean
    : D extends ColorParam
      ? [number, number, number]
      : D extends RangeParam
        ? [number, number]
        : D extends EnumParam<infer O>
          ? O
          : D extends PaletteParam
            ? [number, number, number][]
            : D extends VectorParam
              ? Mutable<D['default']>
              : never;

export type ParamValues<S extends ParamSchema> = { -readonly [K in keyof S]: ParamValue<S[K]> };

function copy<T>(value: T): T {
  if (!Array.isArray(value)) return value;
  return value.map((item) => (Array.isArray(item) ? [...item] : item)) as T;
}

/** A block's values as declared: fresh arrays, free to edit. */
export function paramDefaults<S extends ParamSchema>(schema: S): ParamValues<S> {
  const values: Record<string, unknown> = {};
  for (const [name, definition] of Object.entries(schema)) values[name] = copy(definition.default);
  return values as ParamValues<S>;
}

/** `values` over the declared defaults: what is set wins, a field left out takes its default. */
export function withParamDefaults<S extends ParamSchema>(
  schema: S,
  values: Partial<ParamValues<S>> | Readonly<Record<string, unknown>> | undefined,
): ParamValues<S> {
  const out = paramDefaults(schema) as Record<string, unknown>;
  for (const name of Object.keys(schema)) {
    const value = (values as Record<string, unknown> | undefined)?.[name];
    if (value !== undefined) out[name] = copy(value);
  }
  return out as ParamValues<S>;
}
