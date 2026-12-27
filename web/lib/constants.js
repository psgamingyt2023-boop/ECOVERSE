/* Shared by the server and the browser, so it must not import anything. */
export const CLASS_SEP = ' \u00b7 ';

export const STATUSES = ['all', 'out', 'overdue', 'returned'];

export const TYPES = ['Story', 'Horror', 'Funny', 'Study material', 'Reference', 'Magazine'];

export function classKey(cls, section) {
  return [String(cls || '').trim(), String(section || '').trim()].filter(Boolean).join(CLASS_SEP);
}
