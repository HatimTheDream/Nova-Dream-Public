type NewChat = {
  startKey: string;
  submitKey: string;
  intent: object;
  storage: Pick<Storage, 'getItem' | 'removeItem'>;
};

/** A send belongs to the editor and the uninterrupted connection where it began.
 * Only a fresh start with a confirmed draft copy and no submit can be retired. */
export function checkSendScope(expected: object, current: object | null, copied?: NewChat) {
  if (expected === current) return;
  if (copied) {
    const { startKey, submitKey, intent, storage } = copied;
    if (storage.getItem(submitKey) === null && storage.getItem(startKey) === JSON.stringify(intent))
      storage.removeItem(startKey);
  }
  throw Error('The connection changed. Review your draft before sending.');
}
