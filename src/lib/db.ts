import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    // Query logging is a TEACHING feature: in development every SQL statement
    // scrolls past so the class can watch Prisma work. In production the same
    // log would pour the full text of the firm's legal documents into the
    // server log on every read and write — confidential material does not
    // belong in log files (and nobody needs 40 MB of stdout a day). NODE_ENV
    // is inlined per build mode, so a production build simply never logs.
    log: process.env.NODE_ENV === 'production' ? [] : ['query'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db