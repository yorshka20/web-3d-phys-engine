import swc from '@rollup/plugin-swc';
import { type Plugin, withFilter } from 'vite';

// Oxc, Vite's transformer, does not lower TC39 decorators (oxc-project/oxc#9170), and neither
// browsers nor Node run them yet: SWC lowers them in the source files that have any, after Oxc
// has stripped the types. Shared by web-client's vite config (app and worker builds) and every
// vitest config that loads decorated source.
export function lowerDecorators(): Plugin[] {
  return [
    withFilter(
      swc({
        swc: {
          jsc: {
            target: 'es2022',
            // One copy of the decorator runtime instead of one per decorated file
            externalHelpers: true,
            parser: { syntax: 'ecmascript', decorators: true, autoAccessors: true },
            transform: { decoratorVersion: '2023-11' },
          },
        },
      }),
      { transform: { id: { include: /\.tsx?$/, exclude: /node_modules/ }, code: '@' } },
    ),
    {
      // The helpers are imported from the decorated files, in packages that do not declare
      // them: they resolve from here, where the root declares them
      name: 'decorator-helpers',
      resolveId(source) {
        if (!source.startsWith('@swc/helpers')) return null;
        return this.resolve(source, import.meta.filename, { skipSelf: true });
      },
    },
  ];
}
