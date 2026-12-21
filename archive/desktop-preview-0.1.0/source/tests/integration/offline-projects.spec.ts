import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectRegistry } from '../../apps/server/src/modules/projects/registry';

const unavailable = vi.hoisted(() => new Map<string, string>());
vi.mock('node:process', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:process')>(),
  platform: 'win32',
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...fs,
    realpath: async (path: string) => {
      const code = unavailable.get(path);
      if (code) throw Object.assign(new Error('Path unavailable'), { code });
      return fs.realpath(path);
    },
  };
});

let root: string;
let registry: ProjectRegistry;
beforeEach(async () => {
  unavailable.clear();
  root = await mkdtemp(join(tmpdir(), 'zhiye-offline-'));
  await mkdir(join(root, 'local'));
  registry = new ProjectRegistry(join(root, 'registry'));
  await registry.init();
});
afterEach(async () => {
  await registry.close();
  await rm(root, { recursive: true, force: true });
});

it.each(['ENOENT', 'UNKNOWN'])('历史 Windows 项目因 %s 离线时仍可创建和打开本地项目', async code => {
  const existing = await registry.create('已有本地项目', join(root, 'local', 'existing'));
  const offline = { projectId: randomUUID(), rootPath: join(root, 'offline', '旧项目'), name: '旧项目', lastOpenedAt: existing.lastOpenedAt };
  registry.projects.push(offline);
  await registry.persist();
  for (let path = offline.rootPath;; path = dirname(path)) {
    unavailable.set(path, code);
    if (path === dirname(path)) break;
  }
  await expect(registry.create('新项目', join(root, 'local', 'new'))).resolves.toHaveProperty('name', '新项目');
  await expect(registry.open(existing.rootPath)).resolves.toMatchObject({ projectId: existing.projectId, rootPath: existing.rootPath });
  expect(JSON.parse(await readFile(join(registry.registryRoot, 'projects.json'), 'utf8'))).toContainEqual(offline);
});

it('可访问的项目根仍解析旧记录中的目录联接', async () => {
  const existing = await registry.create('已有本地项目', join(root, 'local', 'existing'));
  const alias = join(root, 'alias');
  await symlink(existing.rootPath, alias, 'junction');
  registry.projects = [{ ...existing, rootPath: alias }];
  await expect(registry.create('子项目', join(existing.rootPath, 'nested'))).rejects.toMatchObject({ code: 'OVERLAPPING_PROJECT' });
});

it('历史记录报告普通权限错误时仍返回错误', async () => {
  const existing = await registry.create('已有本地项目', join(root, 'local', 'existing'));
  unavailable.set(existing.rootPath, 'EACCES');
  await expect(registry.create('新项目', join(root, 'local', 'new'))).rejects.toMatchObject({ code: 'EACCES' });
});
