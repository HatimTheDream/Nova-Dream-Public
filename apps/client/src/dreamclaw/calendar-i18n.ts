import translation from './calendar-en.json';
import { englishLabels } from './english-labels';

// Keep navigation aligned to the fixed English calendar, independent of device locale.
export const calendarIsRtl = false;
export const calendarLabel = englishLabels(translation);
