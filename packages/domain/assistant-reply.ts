/** Read-only preview for one open ordinary reply. Only full state and history
 * establish a final result. Neither request nor reply can initiate work. */
export type ReplyCursor = { id: string; conversationId: string; epoch: string; after: number };
export type ReplyUpdate = Omit<ReplyCursor, 'after'> & (
  | { state: 'text'; sequence: number; text: string }
  | { state: 'waiting'; sequence: number; preview: boolean }
  | { state: 'settled'; sequence: number }
);
export const previewLimit = 96 * 1024;
