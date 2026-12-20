// Collects image files from a folder (recursively, up to 3 levels) for the
// Photos rotation and the Memories widget.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff']);

// Screenshot folders are never photo material for Photos/Memories.
const SKIP_DIRS = new Set(['capturas de pantalla', 'captures', 'screenshots', 'capturas']);

// Photo-like files: large enough to be real photos, not screenshots.
// PNG screenshots usually sit near the screen width with window chrome,
// but some real photos are PNG too, so we only infer from size here and
// let callers combine it with the folder filter above.
export function isScreenshotPath(path) {
    const name = GLib.path_get_basename(path).toLowerCase();
    return /^(screenshot|captura|screen shot|window capture|selecci)/i.test(name) ||
        /(screenshot|captura de pantalla)/i.test(path.toLowerCase());
}

export function isImagePath(path) {
    const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
    return IMAGE_EXTS.has(ext);
}

function collect(dirPath, out, depth) {
    if (depth > 3)
        return;
    let dir;
    try {
        dir = Gio.File.new_for_path(dirPath).enumerate_children(
            'standard::name,standard::type,standard::size', Gio.FileQueryInfoFlags.NONE, null);
    } catch (e) {
        return;
    }
    let info;
    while ((info = dir.next_file(null)) !== null) {
        const name = info.get_name();
        const p = GLib.build_filenamev([dirPath, name]);
        if (info.get_file_type() === Gio.FileType.DIRECTORY) {
            if (!name.startsWith('.') && !SKIP_DIRS.has(name.toLowerCase()) &&
                !SKIP_DIRS.has(name.trim().toLowerCase()))
                collect(p, out, depth + 1);
        } else if (isImagePath(name) && !isScreenshotPath(p)) {
            out.push(p);
        }
    }
    dir.close(null);
}

// Sorted list of image paths under folder ('' -> Pictures folder).
export function collectImages(folder) {
    const root = folder || GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_PICTURES);
    if (!root)
        return [];
    const out = [];
    collect(root, out, 0);
    out.sort();
    return out;
}

// File modification time in ms (0 if unknown).
export function fileTimeMs(path) {
    try {
        return Gio.File.new_for_path(path).query_info('time::modified', Gio.FileQueryInfoFlags.NONE, null).get_modification_date_time().to_unix() * 1000;
    } catch (e) {
        return 0;
    }
}
