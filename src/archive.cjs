const fs = require('node:fs/promises');
const path = require('node:path');
const { dateName } = require('./model.cjs');

const LAYOUTS = ['root', 'year', 'year-month'];
function archiveParts(date, settings) {
  const name = dateName(date, settings.format);
  const layout = settings.archiveLayout || 'root';
  if (!LAYOUTS.includes(layout)) throw Error('不支持的归档方式');
  return [...(layout === 'root' ? [] : [date.slice(0, 4) + '年']),
    ...(layout === 'year-month' ? [Number(date.slice(5, 7)) + '月份'] : []), name];
}
function inside(root, target) {
  const rel = path.relative(root, target);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}
// Resolve the nearest existing ancestor, including junctions/symlinks. Planning
// may reference directories that do not yet exist, but never creates them.
async function confined(root, target) {
  const realRoot = await fs.realpath(root);
  const tail = [];
  let ancestor = path.resolve(target);
  while (true) {
    try { ancestor = await fs.realpath(ancestor); break; }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      // A dangling symlink is not an absent directory.
      const entry = await fs.lstat(ancestor).catch(err => {
        if (err.code !== 'ENOENT') throw err;
        return null;
      });
      if (entry) throw Error('归档路径含失效链接，请选择普通文件夹');
      const parent = path.dirname(ancestor);
      if (parent === ancestor) throw e;
      tail.unshift(path.basename(ancestor)); ancestor = parent;
    }
  }
  const real = path.join(ancestor, ...tail);
  if (!inside(realRoot, real)) throw Error('目标文件必须位于配置的归档根目录内');
  return real;
}
async function scan(root) {
  const realRoot = await fs.realpath(root), index = new Map(), todo = [realRoot];
  let entries = 0, dirs = 0;
  while (todo.length) {
    const dir = todo.pop();
    if (++dirs > 10000) throw Error('归档子文件夹过多，请缩小总文件夹范围后重试');
    let list;
    try { list = await fs.readdir(dir, { withFileTypes: true }); }
    catch { throw Error('无法完整读取归档文件夹，请检查权限或磁盘连接：' + dir); }
    for (const e of list) {
      if (++entries > 100000) throw Error('归档文件过多，请缩小总文件夹范围后重试');
      // Do not inspect backup copies, OS directories, or linked trees.
      if (e.isSymbolicLink() || e.name.startsWith('.') || ['备份', 'backup', 'backups', '$recycle.bin', 'system volume information'].includes(e.name.toLowerCase())) continue;
      const file = path.join(dir, e.name);
      if (e.isDirectory()) todo.push(file);
      else if (e.isFile() && /^(?:\d{4}-\d{2}-\d{2}|\d{4}\.\d{2}\.\d{2}|\d{8})\.xlsx$/i.test(e.name)) {
        const key = e.name.toLowerCase();
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(file);
      }
    }
  }
  return index;
}
function candidates(index, date) {
  return ['YYYY-MM-DD', 'YYYY.MM.DD', 'YYYYMMDD'].flatMap(f => index.get(dateName(date, f).toLowerCase()) || []).sort();
}
module.exports = { LAYOUTS, archiveParts, confined, scan, candidates };
