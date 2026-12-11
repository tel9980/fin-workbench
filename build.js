const fs = require('fs');
const path = require('path');
const SRC = path.join(__dirname, 'src');
const read = (f) => fs.readFileSync(path.join(SRC, f), 'utf8');

const zlib = require('zlib');
// 第三方库优先读仓库内的 vendor/，退回到 /tmp（本地开发时的临时副本）
const vendor = (f) => {
  const a = path.join(__dirname, 'vendor', f);
  const b = path.join('/tmp', f);
  if (fs.existsSync(a)) return a;
  if (fs.existsSync(b)) return b;
  throw new Error('缺少依赖文件 vendor/' + f);
};
const xlsxBuf = fs.readFileSync(vendor('xlsx.full.min.js'));
const xlsx = xlsxBuf.toString('utf8');
const xlsxGzB64 = zlib.deflateRawSync(xlsxBuf, { level: 9 }).toString('base64');
const inflate = read('inflate.js');
const chart = fs.readFileSync(vendor('chart.umd.js'), 'utf8');
const css = read('css.css');
const join = require('./tools/src-join');
const core = join.core();   // 由 src/core/*.js 章节文件拼回（逐字节等同原单体文件）
const pptx = read('pptx.js');
const shareholder = read('shareholder.js');
const app = join.app();     // 同上，src/app/*.js
const tpl = read('index.html');

const guard = (name, code) => {
  if (/<\/script/i.test(code)) throw new Error(name + ' contains </script');
};
guard('xlsx', xlsx); guard('chart', chart); guard('core', core); guard('app', app); guard('inflate', inflate);
guard('pptx', pptx); guard('shareholder', shareholder);

let html = tpl
  .replace('/*__CSS__*/', () => css)
  .replace('/*__XLSX_GZ_B64__*/', () => xlsxGzB64)
  .replace('/*__INFLATE__*/', () => inflate)
  .replace('/*__CHART__*/', () => chart)
  .replace('/*__CORE__*/', () => core)
  .replace('/*__PPTX__*/', () => pptx)
  .replace('/*__SHAREHOLDER__*/', () => shareholder)
  .replace('/*__APP__*/', () => app);

const out = path.join(__dirname, '财务系统.html');
fs.writeFileSync(out, html, 'utf8');
console.log('built', out, (Buffer.byteLength(html, 'utf8') / 1024 / 1024).toFixed(2) + ' MB');

/* v98 P0-3：Service Worker 的缓存版本号跟 package.json 一起走。
   以前靠人记得改，从 v7 一直忘到 v96 —— 用户那边旧缓存永远清不掉。
   构建时顺手同步；忘了提交也没关系，npm test 里有一道 --check 断言会红。 */
try {
  const swr = require('./tools/sw-version').apply();
  if (swr.changed) console.log('sw.js CACHE:', swr.cur, '→', swr.want);
} catch (e) {
  console.error('✗ sw.js 版本同步失败：' + e.message);
  process.exitCode = 1;
}
