// null means the desktop explicitly enabled access until stopped; 0 is off.
export const computerAccessActive = (until: number | null, now = Date.now()) => until === null || until > now;
