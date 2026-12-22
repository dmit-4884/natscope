import { z } from 'zod'

// Zod compiles schemas with eval, which the content security policy of the server forbids.
z.config({ jitless: true })
