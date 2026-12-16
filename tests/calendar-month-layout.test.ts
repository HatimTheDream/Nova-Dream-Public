import test from 'node:test';
import assert from 'node:assert/strict';
import { compactMonth, monthEventGeometry, monthEventLayout, monthFocusIndex } from '../apps/client/src/calendar-month-layout';

test('a short month cell reserves an honest count instead of clipping its third event', () => {
  assert.deepEqual(monthEventLayout(3, 50), { visible: 1, hidden: 2, inlineOverflow: false });
  assert.deepEqual(monthEventLayout(2, 50), { visible: 2, hidden: 0, inlineOverflow: false });
  assert.deepEqual(monthEventLayout(1, 50), { visible: 1, hidden: 0, inlineOverflow: false });
});

test('resizing reveals complete rows and retains the existing three-event summary limit', () => {
  assert.deepEqual(monthEventLayout(3, 76), { visible: 3, hidden: 0, inlineOverflow: false });
  assert.deepEqual(monthEventLayout(4, 76), { visible: 2, hidden: 2, inlineOverflow: false });
  assert.deepEqual(monthEventLayout(7, 200), { visible: 3, hidden: 4, inlineOverflow: false });
  assert.deepEqual(monthEventLayout(3, 75.9), { visible: 1, hidden: 2, inlineOverflow: false });
});

test('a cell too short for even the summary moves its complete count to the date control', () => {
  assert.deepEqual(monthEventLayout(3, 23), { visible: 0, hidden: 3, inlineOverflow: true });
  assert.deepEqual(monthEventLayout(3, 24), { visible: 0, hidden: 3, inlineOverflow: false });
  assert.deepEqual(monthEventLayout(0, 0), { visible: 0, hidden: 0, inlineOverflow: false });
});

test('every ordinary-height result fits complete rows and accounts for every saved event', () => {
  const { event, more, gap } = monthEventGeometry;
  for (let count = 0; count <= 20; count++) for (let height = 0; height <= 150; height++) {
    const result = monthEventLayout(count, height);
    assert.equal(result.visible + result.hidden, count);
    if (result.inlineOverflow) { assert.equal(result.visible, 0); assert.ok(height < more); }
    else {
      const rows = result.visible + Number(result.hidden > 0);
      assert.ok(result.visible * event + (result.hidden ? more : 0) + Math.max(0, rows - 1) * gap <= height);
    }
  }
});

test('every interactive month row has at least a 24px target', () => {
  assert.ok(monthEventGeometry.event >= 24);
  assert.ok(monthEventGeometry.more >= 24);
});

test('narrow grids use dates with counts, full columns use titled event rows', () => {
  assert.equal(compactMonth(320), true);
  assert.equal(compactMonth(390), true);
  assert.equal(compactMonth(671), true);
  assert.equal(compactMonth(672), false);
  assert.equal(compactMonth(0), false);
  assert.deepEqual(monthEventLayout(3, 40), { visible: 0, hidden: 3, inlineOverflow: false });
});

test('month keyboard navigation stays in the displayed grid and follows row endpoints', () => {
  for (let i = 0; i < 42; i++) {
    assert.equal(monthFocusIndex(i, 'Home', 42), Math.floor(i / 7) * 7);
    assert.equal(monthFocusIndex(i, 'End', 42), Math.floor(i / 7) * 7 + 6);
    for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) {
      const next = monthFocusIndex(i, key, 42)!;
      assert.ok(next >= 0 && next < 42);
    }
    assert.equal(monthFocusIndex(i, 'Enter', 42), undefined);
  }
});
