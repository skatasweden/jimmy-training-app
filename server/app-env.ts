/**
 * The Hono environment shared by the app and every domain router: the variables the middlewares
 * set (`authMiddleware` → AuthVariables; `requireMembership` → OrgVariables, added in Task 4).
 * One place, so a router never declares its own divergent variable shape.
 */
import type { AuthVariables } from './middleware/auth.js'

export type AppEnv = { Variables: AuthVariables }
