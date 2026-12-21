import { lstat, realpath } from 'node:fs/promises';
import * as nativePaths from 'node:path';

export function relativeWithin(root: string, path: string, paths = nativePaths): string | null {
  const relative = paths.relative(root, path);
  if (paths.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${paths.sep}`)) return null;
  return relative;
}

export async function canonicalPath(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    const parent = nativePaths.dirname(path);
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || parent === path) throw error;
    const entry = await lstat(path).catch((statError: NodeJS.ErrnoException) => {
      if (statError.code !== 'ENOENT') throw statError;
      return null;
    });
    // A dangling link exists even though realpath could not resolve its target.
    if (entry) throw error;
    return nativePaths.join(await canonicalPath(parent), nativePaths.basename(path));
  }
}
