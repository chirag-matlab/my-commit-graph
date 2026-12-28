/**
 * Arrange files by folder: { name, folders, files }.
 * A folder that only holds one other folder is joined with it, as in "app/api/v1".
 */
export function fileTree(files) {
  const root = { name: '', folders: new Map(), files: [] };
  for (const file of files) {
    let folder = root;
    for (const name of file.path.split('/').slice(0, -1)) {
      if (!folder.folders.has(name)) folder.folders.set(name, { name, folders: new Map(), files: [] });
      folder = folder.folders.get(name);
    }
    folder.files.push(file);
  }
  return { ...tidy(root), name: '' };
}

function tidy(folder) {
  const folders = [...folder.folders.values()].map(tidy).sort((a, b) => a.name.localeCompare(b.name));
  const [only] = folders;
  if (folder.name && folders.length === 1 && !folder.files.length) return { ...only, name: `${folder.name}/${only.name}` };
  return { name: folder.name, folders, files: folder.files };
}

export const countFiles = (folder) => folder.files.length + folder.folders.reduce((sum, inner) => sum + countFiles(inner), 0);
