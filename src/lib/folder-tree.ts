// Folder tree helpers — the first TREE structure in the codebase.
//
// The database stores folders FLAT: each row knows its own parentId (or null
// for top-level). But a sidebar needs a NESTED shape: a folder renders its
// children, each child renders ITS children, and so on. These three pure
// functions convert between the two shapes.
//
// Reading guide (this is your Day 3 preview — loops doing real work):
//   buildFolderTree    -> one pass to index, one pass to attach children
//   folderPathLabel    -> walks UP the chain with a while loop
//   folderSelectOptions-> flattens the tree back into an ordered, indented list
//
// Notice what none of them do: print, fetch, or mutate their inputs.
// They take data in and return new data out. That's the return-only rule
// from your six-line checklist, applied to real app code.
import type { LexFolder } from '@/lib/mmg-types';

// A folder plus its children — the nested shape the sidebar renders.
// children is built by buildFolderTree; it never comes from the API.
interface FolderNode extends LexFolder {
  children: FolderNode[];
}

// Build the nested tree from the flat list the API returns.
// Step 1: put every folder in a map keyed by its id, pre-armed with an
//         empty children array (so we can attach to it in step 2).
// Step 2: walk the flat list again; each folder with a parentId attaches
//         itself to its parent's children array. Folders with parentId null
//         are roots and go straight onto the result.
export function buildFolderTree(folders: LexFolder[]): FolderNode[] {
  const byId = new Map<string, FolderNode>();
  for (const folder of folders) {
    byId.set(folder.id, { ...folder, children: [] });
  }

  const roots: FolderNode[] = [];
  for (const folder of byId.values()) {
    if (folder.parentId === null) {
      roots.push(folder);
    } else {
      const parent = byId.get(folder.parentId);
      if (parent) {
        parent.children.push(folder);
      } else {
        // Defensive: a parent id with no matching row would be a data bug.
        // Treat the orphan as a root rather than losing it silently.
        roots.push(folder);
      }
    }
  }

  return roots;
}

// Human label for a folder INCLUDING its ancestors, e.g. "Negotiation / Correspondence".
// Walks up the parentId chain (child -> parent -> grandparent ...), collecting
// names, then reverses them because we collected backwards.
export function folderPathLabel(folders: LexFolder[], folderId: string): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  let current = byId.get(folderId) ?? null;

  while (current !== null) {
    names.push(current.name);
    // parentId is string | null; the ?? null keeps the loop honest when the
    // id is somehow missing from the list (same defensive rule as above).
    current = current.parentId ? (byId.get(current.parentId) ?? null) : null;
  }

  return names.reverse().join(' / ');
}

// The full chain of folders from the top level DOWN TO the target, in
// root-first order — exactly what a breadcrumb needs: every segment is a
// button that can walk back up one level. Returns [] when the id is unknown.
export function folderPathNodes(folders: LexFolder[], folderId: string): LexFolder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: LexFolder[] = [];
  let current = byId.get(folderId) ?? null;

  while (current !== null) {
    chain.push(current);
    current = current.parentId ? (byId.get(current.parentId) ?? null) : null;
  }

  return chain.reverse();
}

// One row for a "choose a folder" dropdown: the display label (indented with
// em-spaces so depth is visible) and how deep it sits. Ordered parent-before-
// children so a select reads like the sidebar tree.
interface FolderOption {
  id: string;
  label: string;
  depth: number;
}

function collectOptions(nodes: FolderNode[], depth: number, out: FolderOption[]): void {
  for (const node of nodes) {
    out.push({ id: node.id, label: node.name, depth });
    collectOptions(node.children, depth + 1, out);
  }
}

export function folderSelectOptions(folders: LexFolder[]): FolderOption[] {
  const out: FolderOption[] = [];
  collectOptions(buildFolderTree(folders), 0, out);
  return out;
}
