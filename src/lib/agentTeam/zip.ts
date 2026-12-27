/** Writes a small ZIP archive without compression. Project files are short texts, so that is enough. */
import type { ProjectFile } from './types';

const TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xedb88320 : value >>> 1;
  return value >>> 0;
});

function checksum(bytes: Uint8Array): number {
  let value = 0xffffffff;
  for (const byte of bytes) value = (value >>> 8) ^ TABLE[(value ^ byte) & 0xff];
  return (value ^ 0xffffffff) >>> 0;
}

function numbers(...fields: Array<[value: number, size: 2 | 4]>): Uint8Array {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [, size]) => sum + size, 0)));
  let at = 0;
  for (const [value, size] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

/** All files go into one folder, so that unpacking does not scatter them. */
export function makeZip(folder: string, files: ProjectFile[], now = new Date()): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  const parts: Uint8Array[] = [];
  const directory: Uint8Array[] = [];
  let size = 0;
  for (const file of files) {
    const name = encoder.encode(`${folder}/${file.path}`);
    const content = encoder.encode(file.content);
    // 0x0800 says that names are UTF-8. The method 0 means "stored".
    const shared: Array<[number, 2 | 4]> = [
      [20, 2], [0x0800, 2], [0, 2], [time, 2], [date, 2], [checksum(content), 4], [content.length, 4], [content.length, 4], [name.length, 2], [0, 2],
    ];
    directory.push(numbers([0x02014b50, 4], [20, 2], ...shared, [0, 2], [0, 2], [0, 2], [0, 4], [size, 4]), name);
    const local = [numbers([0x04034b50, 4], ...shared), name, content];
    parts.push(...local);
    size += local.reduce((sum, part) => sum + part.length, 0);
  }
  const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
  const end = numbers([0x06054b50, 4], [0, 2], [0, 2], [files.length, 2], [files.length, 2], [directorySize, 4], [size, 4], [0, 2]);
  const archive = new Uint8Array(size + directorySize + end.length);
  let at = 0;
  for (const part of [...parts, ...directory, end]) {
    archive.set(part, at);
    at += part.length;
  }
  return archive;
}

/** A file name that every system accepts. */
export function folderName(title: string): string {
  return title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50).toLowerCase() || 'susi-project';
}
