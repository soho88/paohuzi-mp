import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mp = path.join(root, 'miniprogram');
const problems = [];

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else files.push(full);
  }
  return files;
}

const files = await walk(mp);
for (const file of files) {
  const rel = path.relative(root, file);
  if (file.endsWith('.js')) {
    try {
      await transform(await readFile(file, 'utf8'), { loader: 'js', format: 'esm', target: 'es2019' });
    } catch (error) {
      problems.push(`${rel}: ${error.message}`);
    }
  } else if (file.endsWith('.json')) {
    try {
      JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      problems.push(`${rel}: ${error.message}`);
    }
  }
}

// 检查 app.json 中每个页面四件套是否齐全
const app = JSON.parse(await readFile(path.join(mp, 'app.json'), 'utf8'));
for (const page of app.pages) {
  for (const ext of ['.js', '.json', '.wxml', '.wxss']) {
    const file = path.join(mp, `${page}${ext}`);
    try {
      const info = await stat(file);
      if (!info.isFile()) problems.push(`缺少页面文件：${page}${ext}`);
    } catch {
      problems.push(`缺少页面文件：${page}${ext}`);
    }
  }
}

// 简易 WXML 标签配对检查
for (const file of files.filter(item => item.endsWith('.wxml'))) {
  const rel = path.relative(root, file);
  let source = await readFile(file, 'utf8');
  source = source.replace(/<!--[\s\S]*?-->/g, '').replace(/\{\{[\s\S]*?\}\}/g, 'expr');
  const stack = [];
  const tagRe = /<\/?([a-zA-Z][\w-]*)([^>]*)>/g;
  let match;
  while ((match = tagRe.exec(source))) {
    const [whole, tag, rest] = match;
    if (whole.startsWith('</')) {
      const open = stack.pop();
      if (open !== tag) problems.push(`${rel}: 标签不配对 </${tag}>，期望 </${open ?? '无'}>`);
    } else if (!rest.trim().endsWith('/')) {
      stack.push(tag);
    }
  }
  if (stack.length) problems.push(`${rel}: 未闭合标签 ${stack.join(', ')}`);
}

if (problems.length) {
  console.error('检查发现问题：');
  for (const problem of problems) console.error(' -', problem);
  process.exit(1);
}
console.log(`检查通过：${files.filter(file => file.endsWith('.js')).length} 个 JS、${files.filter(file => file.endsWith('.wxml')).length} 个 WXML、${files.filter(file => file.endsWith('.json')).length} 个 JSON`);
