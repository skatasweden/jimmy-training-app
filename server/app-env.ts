/**
 * The Hono environment shared by the app and every domain router: the variables the middlewares
 * set (`authMiddleware` → AuthVariables; `requireMembership` → OrgVariables).
 * One place, so a router never declares its own divergent variable shape.
 */
import type { AuthVariables } from './middleware/auth.js'
import type { OrgVariables } from './middleware/org-access.js'

export type AppEnv = { Variables: AuthVariables & OrgVariables }
