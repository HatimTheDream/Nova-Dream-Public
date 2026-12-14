import type { CalendarGroupReview } from './calendar-groups.js';

export const calendarGroupRemoved = (item: CalendarGroupReview['items'][number]) => ['confirmed', 'observed'].includes(item.operation?.state ?? '');
export const calendarGroupUncertain = (item: CalendarGroupReview['items'][number]) => ['applying', 'unknown'].includes(item.operation?.state ?? '');
