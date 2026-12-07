import type { Plugin } from 'vite';

// Shared by web-client's vite.config and each package's vitest config: any
// environment that imports renderer/ecs source needs .wgsl/.gltf inlined as
// strings, or Rollup tries to parse them as JavaScript.
export function wgslLoader(): Plugin {
  return {
    name: 'wgsl-loader',
    transform(code, id) {
      if (id.endsWith('.wgsl')) {
        return `export default ${JSON.stringify(stripWGSLComments(code))};`;
      }
    },
  };
}

// Comments never reach the GPU: every .wgsl file (composed fragments and the passes' own
// shaders alike) becomes a string here, so this is the one place they are dropped. Each
// comment is replaced by the newlines it spanned (a block comment on one line by a space, as
// it separates tokens), so a line number in a shader compile error still points at the same
// line of the file. Block comments nest (WGSL spec
// §3.1); WGSL has no string literals, so no other token can contain a comment opener.
export function stripWGSLComments(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    if (source.startsWith('//', i)) {
      const end = source.indexOf('\n', i);
      i = end === -1 ? source.length : end;
    } else if (source.startsWith('/*', i)) {
      const start = out.length;
      let depth = 0;
      do {
        if (source.startsWith('/*', i)) {
          depth++;
          i += 2;
        } else if (source.startsWith('*/', i)) {
          depth--;
          i += 2;
        } else {
          if (source[i] === '\n') out += '\n';
          i++;
        }
      } while (depth > 0 && i < source.length);
      if (out.length === start) out += ' ';
    } else {
      out += source[i++];
    }
  }
  return out.replace(/[ \t]+$/gm, '');
}

export function gltfLoader(): Plugin {
  return {
    name: 'gltf-loader',
    transform(code, id) {
      if (id.endsWith('.gltf')) {
        return `export default ${JSON.stringify(code)};`;
      }
    },
  };
}
