import { cp, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const from = path.join(root, 'miniprogram', 'shared');
const to = path.join(root, 'server', 'src', 'shared');

await rm(to, { recursive: true, force: true });
await cp(from, to, { recursive: true });
console.log('shared 逻辑已同步到服务端目录');
