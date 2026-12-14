import { englishLabels } from './english-labels';

// Original image controls, scoped to Inbox so it can load before Calendar.
export const inboxLabel = englishLabels({
  image: { zoomIn: 'Zoom in', zoomOut: 'Zoom out', rotate: 'Rotate', save: 'Download image' },
  media: { imageControls: 'Scroll to zoom · Drag to pan · R to rotate · 0 to reset · Esc to close' },
});
