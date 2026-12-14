import test from 'node:test';
import assert from 'node:assert/strict';
import { createInstance } from 'i18next';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import calendar from '../apps/client/src/dreamclaw/calendar-en.json';
import { calendarIsRtl, calendarLabel } from '../apps/client/src/dreamclaw/calendar-i18n';
import { inboxLabel } from '../apps/client/src/dreamclaw/inbox-i18n';
import { getFallbackDeliveryChannels } from '../apps/client/src/dreamclaw/pages/Calendar/deliveryChannels';
import { ReminderBadge } from '../apps/client/src/dreamclaw/pages/Calendar/ReminderBadge';
import { ImageLightbox } from '../apps/client/src/dreamclaw/components/Chat/ChatImage';

const inbox = {
  image: { zoomIn: 'Zoom in', zoomOut: 'Zoom out', rotate: 'Rotate', save: 'Download image' },
  media: { imageControls: 'Scroll to zoom · Drag to pan · R to rotate · 0 to reset · Esc to close' },
};

test('Calendar and Inbox match the previous English reader for every label and delivery fallback', async () => {
  for (const [translation, label] of [[calendar, calendarLabel], [inbox, inboxLabel]] as const) {
    const previous = createInstance();
    await previous.init({ lng: 'en', fallbackLng: 'en', initAsync: false,
      interpolation: { escapeValue: false }, resources: { en: { translation } } });
    function compare(group: object, prefix = '') {
      for (const [name, value] of Object.entries(group)) {
        const key = prefix + name;
        if (typeof value === 'string') assert.equal(label(key, 'fallback'), previous.t(key), key);
        else compare(value, key + '.');
      }
    }
    compare(translation);
    assert.equal(label('missing'), previous.t('missing'));
    assert.equal(label('missing', ''), previous.t('missing', ''));
    if (translation === calendar) {
      assert.equal(calendarIsRtl, previous.dir() === 'rtl');
      for (const channel of getFallbackDeliveryChannels()) {
        const key = 'calendar.delivery.' + channel.id;
        assert.equal(calendarLabel(key, channel.label), previous.t(key, channel.label));
      }
    }
  }
});

test('labels cannot cross catalogs or look up inherited and non-label fields', () => {
  assert.equal(inboxLabel('calendar.title', 'Image'), 'Image');
  for (const key of ['image.save', 'calendar.field', 'calendar.title.0', 'calendar.__proto__', 'constructor.name']) {
    assert.equal(calendarLabel(key, 'fallback'), 'fallback');
  }
});

test('reminders and the image viewer render their controls and keyboard hint without a provider', () => {
  const badge = renderToStaticMarkup(createElement(ReminderBadge, { status: 'scheduled' }));
  assert.ok(badge.includes('title="' + calendar.calendar.reminder.scheduled + '"'));
  const viewer = renderToStaticMarkup(createElement(ImageLightbox, { src: 'blob:fixture', onClose() {} }));
  for (const title of Object.values(inbox.image)) assert.ok(viewer.includes('title="' + title + '"'));
  assert.ok(viewer.includes(inbox.media.imageControls));
});
