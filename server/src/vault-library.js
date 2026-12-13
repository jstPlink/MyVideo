// Organizzazione dei file della sezione privata: quali sono video, quali immagini e quali copertine.
// Funzioni pure (nessun database, nessuna rete).
import path from 'node:path';
import { isVideo, extOf, stripExt } from './parser.js';

export const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'avif']);
export const isImage = (name) => IMAGE_EXT.has(extOf(name));

/** Nomi (senza estensione) delle immagini che fanno da copertina all'intera cartella. */
const FOLDER_COVERS = ['cover', 'folder', 'poster', 'copertina'];
/** Suffissi ammessi per la copertina di un singolo video: "Video-poster.jpg", "Video.cover.png". */
const COVER_SUFFIX = /[\s._-](poster|cover|thumb|copertina)$/;

/**
 * @param {{path:string,size:number}[]} files
 * @returns {{path,dir,name,size,ext,type:'video'|'image',coverPath:string|null}[]}
 * Un'immagine usata come copertina di un video (stesso nome) non compare anche tra le immagini.
 */
export function organize(files) {
  const byDir = new Map();
  for (const f of files) {
    if (!isVideo(f.path) && !isImage(f.path)) continue;
    const dir = path.posix.dirname(f.path);
    if (!byDir.has(dir)) byDir.set(dir, []);
    byDir.get(dir).push({ path: f.path, dir, name: path.posix.basename(f.path), size: f.size });
  }
  const out = [];
  for (const list of byDir.values()) {
    const videos = list.filter((f) => isVideo(f.name));
    const images = list.filter((f) => isImage(f.name));
    const stem = (f) => (isImage(f.name) ? f.name.slice(0, f.name.lastIndexOf('.')) : stripExt(f.name)).toLowerCase();
    const folderCover = images.find((i) => FOLDER_COVERS.includes(stem(i)));
    const used = new Set();
    for (const v of videos) {
      const own = images.find((i) => stem(i) === stem(v)) || images.find((i) => stem(i).replace(COVER_SUFFIX, '') === stem(v));
      if (own) used.add(own.path);
      const cover = own || folderCover;
      if (cover) used.add(cover.path);
      out.push({ ...v, ext: extOf(v.name), type: 'video', coverPath: cover?.path || null });
    }
    for (const i of images) {
      if (!used.has(i.path)) out.push({ ...i, ext: extOf(i.name), type: 'image', coverPath: null });
    }
  }
  return out;
}

/** Nome leggibile di un file (senza estensione e separatori). */
export function displayName(name) {
  const i = name.lastIndexOf('.');
  return (i > 0 ? name.slice(0, i) : name).replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim() || name;
}

/** Titolo di una cartella: "A / B"; la radice prende il nome indicato. */
export function folderName(dir, rootName) {
  const parts = dir.split('/').filter(Boolean);
  return parts.length ? parts.join(' / ') : rootName;
}
