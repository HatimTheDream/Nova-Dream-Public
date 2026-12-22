import { buildSync } from 'esbuild';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { join, resolve } from 'node:path';

// OpenClaw captures the full package of each imported dependency before it loads
// an extension. A self-contained entry keeps validation code, not the dependency's
// tests, declarations and other build formats. Leave the service's own modules intact.
const plugins = ['worker-plugin', 'source-plugin', 'module-plugin', 'account-plugin', 'direct-agent-plugin'];
const root = 'dist/service/apps/service';
const license = readFileSync(new URL('./LICENSE', import.meta.resolve('zod/package.json')), 'utf8').trim();
const built = buildSync({
  entryPoints: plugins.map(plugin => join(root, plugin, 'index.js')),
  outbase: root, outdir: root, allowOverwrite: true, write: false, metafile: true,
  bundle: true, platform: 'node', format: 'esm', target: 'node22', keepNames: true,
  legalComments: 'eof', footer: { js: `/* zod\n${license}\n*/` },
});
for (const [file, meta] of Object.entries(built.metafile.outputs)) {
  if (meta.imports.some(i => !isBuiltin(i.path))) throw Error(`Unbundled plugin dependency in ${file}`);
  if (meta.bytes > 2 * 1024 * 1024) throw Error(`Plugin exceeds the entrypoint limit in ${file}`);
}
for (const plugin of plugins) {
  const target = join(root, plugin);
  const file = built.outputFiles.find(output => output.path === resolve(target, 'index.js'));
  if (!file) throw Error(`Missing plugin bundle for ${plugin}`);
  writeFileSync(file.path, file.contents);
  for (const name of ['openclaw.plugin.json', 'package.json']) copyFileSync(join('apps/service', plugin, name), join(target, name));
}
