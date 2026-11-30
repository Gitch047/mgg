// Version 6.15 — TURNING AN OPERATING-SYSTEM DRAG INTO A FILE LIST.
//
// When files are dragged from Finder/Explorer into a browser, the drop event
// carries a DataTransfer. For LOOSE files its `files` list is enough — but a
// FOLDER arrives as an empty file, useless on its own. The real mechanism is
// the entries API: every item can be asked (webkitGetAsEntry) for a
// FileSystemEntry — a FileEntry (one file) or a FileSystemDirectoryEntry (a
// folder) that we walk recursively. All Chromium, Firefox and Safari builds
// this app targets support it; the newer getAsFileSystemHandle() is
// Chromium-only, so the entries API is the portable choice.
//
// THREE FAMOUS GOTCHAS, all handled here (each one is a comment at the spot):
//   1. The items list evaporates the moment this handler yields — every
//      webkitGetAsEntry() call happens SYNCHRONOUSLY before any await.
//   2. readEntries() returns AT MOST 100 entries per call — we keep calling
//      it until it returns an empty array, or big folders get truncated.
//   3. Operating systems inject junk (macOS .DS_Store, Windows Thumbs.db,
//      desktop.ini) — those names are filtered out.
//
// Reading guide: this module is pure data plumbing — files in, a promise of
// { files, folderCount, readErrors } out. It knows nothing about the drive,
// folders in the database, or the upload route. The UI composes it.

// Module-internal on purpose (v6.15.1 audit): consumers infer it from
// CollectedDrop.files and the collector return values — nobody names it.
interface DroppedFile {
  file: File;
  // The path INSIDE the drop, e.g. "Contracts/Acme/nda.pdf". Loose files have
  // no directory part — just their name. This is what the upload runner uses
  // to mirror the folder tree into the database.
  relativePath: string;
}

export interface CollectedDrop {
  files: DroppedFile[];
  // How many FOLDERS the drop contains (the dropped root folder counts). 0 =
  // a documents-only drop — the case the destination dialog exists for.
  folderCount: number;
  // Names the browser refused to hand over (rare permission hiccups on
  // network drives) — surfaced honestly in the destination dialog.
  readErrors: string[];
}

// Junk files the operating systems inject into every folder.
const JUNK_FILE_NAMES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini', '.localized']);

// Module-internal on purpose (v6.15.1 audit): the filter runs inside the
// walker and the loose-file collector below — no caller outside needs it.
function isJunkFileName(name: string): boolean {
  return JUNK_FILE_NAMES.has(name);
}

// ── The directory-reader loop (gotcha 2) ────────────────────────────────────
function readAllDirectoryEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const all: FileSystemEntry[] = [];
    const readBatch = (): void => {
      reader.readEntries(
        (entries) => {
          if (entries.length === 0) {
            resolve(all); // an empty batch means the directory is exhausted
            return;
          }
          all.push(...entries);
          readBatch(); // NOT done yet — the next call continues where this stopped
        },
        (err) => reject(err)
      );
    };
    readBatch();
  });
}

// file() is callback-based; promisify it so the walk can await in sequence.
function entryToFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

interface WalkState {
  files: DroppedFile[];
  folderCount: number;
  readErrors: string[];
}

async function walkEntry(entry: FileSystemEntry, parentPath: string, state: WalkState): Promise<void> {
  if (entry.isFile) {
    if (isJunkFileName(entry.name)) return; // gotcha 3
    try {
      const file = await entryToFile(entry as FileSystemFileEntry);
      state.files.push({ file, relativePath: `${parentPath}${entry.name}` });
    } catch {
      state.readErrors.push(entry.name);
    }
    return;
  }
  if (entry.isDirectory) {
    state.folderCount += 1;
    const dir = entry as FileSystemDirectoryEntry;
    try {
      const children = await readAllDirectoryEntries(dir.createReader());
      for (const child of children) {
        await walkEntry(child, `${parentPath}${entry.name}/`, state);
      }
    } catch {
      state.readErrors.push(`${entry.name}/`);
    }
  }
}

// THE entry point. Call it SYNCHRONOUSLY inside the drop handler — the
// synchronous first loop below is the part that must not be delayed.
export function collectFilesFromDataTransfer(dt: DataTransfer): Promise<CollectedDrop> {
  const state: WalkState = { files: [], folderCount: 0, readErrors: [] };

  // Gotcha 1: capture every entry NOW, before the first await. After this
  // function yields, the DataTransferItemList is dead weight.
  const entries: FileSystemEntry[] = [];
  const items = dt.items ? Array.from(dt.items) : [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const entry = typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }

  // Fallback — no entries means either an old browser or a SYNTHETIC
  // DataTransfer (built in page code, as the automated tests do). Both offer
  // only the flat `files` list: upload them as loose documents at the root.
  if (entries.length === 0) {
    for (const file of Array.from(dt.files ?? [])) {
      if (isJunkFileName(file.name)) continue;
      state.files.push({ file, relativePath: file.name });
    }
    return Promise.resolve({ files: state.files, folderCount: 0, readErrors: [] });
  }

  return (async () => {
    for (const entry of entries) {
      await walkEntry(entry, '', state);
    }
    return { files: state.files, folderCount: state.folderCount, readErrors: state.readErrors };
  })();
}

// The same shape from a FILE INPUT — used by the "Upload" button fallback
// (the only path touch devices have). A folder input (webkitdirectory) marks
// every File with a webkitRelativePath like "SelectedFolder/sub/nda.pdf",
// which mirrors exactly like a dragged tree.
export function collectedFromInputFiles(list: FileList | null): CollectedDrop {
  const files: DroppedFile[] = [];
  const directories = new Set<string>();
  for (const file of Array.from(list ?? [])) {
    if (isJunkFileName(file.name)) continue;
    const relativePath = file.webkitRelativePath && file.webkitRelativePath.length > 0 ? file.webkitRelativePath : file.name;
    files.push({ file, relativePath });
    const dir = directoryOf(relativePath);
    if (dir) directories.add(dir);
  }
  return { files, folderCount: directories.size, readErrors: [] };
}

// "Contracts/Acme/nda.pdf" -> "Contracts/Acme"; "nda.pdf" -> "" (loose file).
export function directoryOf(relativePath: string): string {
  const cut = relativePath.lastIndexOf('/');
  return cut >= 0 ? relativePath.slice(0, cut) : '';
}

// Every distinct directory path a drop contains, PARENTS FIRST — exactly the
// order the folder-mirroring step must create them in.
export function directoryPathsInOrder(files: DroppedFile[]): string[] {
  const seen = new Set<string>();
  for (const { relativePath } of files) {
    const dir = directoryOf(relativePath);
    if (!dir) continue;
    seen.add(dir);
    // Also register every ancestor: "A/B" implies "A" must exist first.
    let cursor = dir;
    while (true) {
      const parent = directoryOf(cursor);
      if (!parent || seen.has(parent)) break;
      seen.add(parent);
      cursor = parent;
    }
  }
  // Sort by number of segments so parents always come before their children.
  return Array.from(seen).sort((a, b) => a.split('/').length - b.split('/').length);
}
