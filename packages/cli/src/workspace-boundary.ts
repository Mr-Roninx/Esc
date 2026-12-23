import * as fs from 'fs';
import * as path from 'path';

/** Resolve existing ancestors too, so a symlink cannot redirect a future file outside the workspace. */
export function workspacePath(root: string, target: string): string {
  const base = fs.realpathSync(root);
  const candidate = path.resolve(base, target);
  const inside = (value: string) => {
    const relative = path.relative(base, value);
    return (
      relative === '' ||
      (!path.isAbsolute(relative) &&
        relative !== '..' &&
        !relative.startsWith(`..${path.sep}`))
    );
  };
  // Linux and macOS take "\\" as part of a name, but the path may later be used on Windows
  const windowsCandidate = path.resolve(base, path.relative(base, candidate).replace(/\\/g, '/'));
  if (!inside(candidate) || !inside(windowsCandidate)) throw new Error('Storage path escapes workspace');
  let ancestor = candidate;
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  if (!inside(fs.realpathSync(ancestor)))
    throw new Error('Storage symlink escapes workspace');
  return candidate;
}
