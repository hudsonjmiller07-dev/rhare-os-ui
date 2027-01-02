// How big an attached file may be, for every part of the server that moves one.
export const MIB = 2 ** 20
export const GIB = 2 ** 30
// Up to here a file goes up in one request, as it always has.
export const SMALL_FILE = 25 * MIB
// A bigger file goes up in parts of this size.
export const PART = 8 * MIB
export const FILE_MAX = 4 * GIB
export const MESSAGE_MAX = 8 * GIB
// All attachments together, and what must stay free on the disk.
export const ALL_MAX = 12 * GIB
export const FREE_MIN = 5 * GIB
// Above this a file is left out of backups and can be deleted on its own.
export const BIG_FILE = 100 * MIB
