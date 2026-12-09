'use strict';
// 复用项目自带编译器运行 TS 逻辑测试，不安装依赖、不写共享 node_modules。
const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
async function compile(input, out) {
  const { rolldown } = await import('rolldown');
  const bundle = await rolldown({ input, platform: 'node', external: [/^node:/], onwarn: warning => { if (warning.code !== 'EVAL') console.warn(warning.message); } });
  try { await bundle.write({ file: out, format: 'cjs' }); } finally { await bundle.close(); }
  return out;
}
module.exports = { compile };
if (require.main === module) (async () => {
  const root = path.resolve(__dirname, '..'), out = path.join(root, '.out', 'logic-tests');
  fs.mkdirSync(out, { recursive: true });
  for (const file of process.argv.slice(2)) {
    console.log('\nTEST ' + file);
    const target = await compile(path.resolve(root, file), path.join(out, path.basename(file) + '.cjs'));
    const r = spawnSync(process.execPath, [target], { cwd: root, stdio: 'inherit' });
    if (r.status !== 0) process.exit(r.status || 1);
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
