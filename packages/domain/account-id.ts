import { z } from 'zod';

/** Service-owned account IDs are opaque; OAuth currently uses provider:subject-hash. */
export const accountIdSchema = z.string().regex(/^[A-Za-z0-9:_-]{1,100}$/);
