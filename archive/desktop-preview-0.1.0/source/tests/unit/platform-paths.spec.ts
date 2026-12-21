import { win32 } from 'node:path';
import { expect, it } from 'vitest';
import { relativeWithin } from '../../apps/server/src/core/platform-paths';

it.each([
  [String.raw`C:\学习 项目`, String.raw`c:\学习 项目\backups\..教材.zip`, String.raw`backups\..教材.zip`],
  [String.raw`C:\学习 项目`, String.raw`C:\学习 项目\..资料`, '..资料'],
  [String.raw`C:\学习 项目`, String.raw`c:\学习 项目`, ''],
  [String.raw`C:\学习 项目`, String.raw`C:\学习 项目\..\别的项目`, null],
  [String.raw`C:\学习 项目`, String.raw`C:\学习 项目副本\backup.zip`, null],
  [String.raw`C:\学习 项目`, String.raw`D:\学习 项目\backups\备份.zip`, null],
  [String.raw`\\主机\资料\学习 项目`, String.raw`\\主机\资料\学习 项目/staging/导出.zip`, String.raw`staging\导出.zip`],
  [String.raw`\\主机\资料\学习 项目`, String.raw`\\主机\另一共享\学习 项目\导出.zip`, null],
])('判断 Windows 路径 %s 下的 %s', (root, path, expected) => {
  expect(relativeWithin(root, path, win32)).toBe(expected);
});
