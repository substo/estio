import { databaseUrl } from './database-url';
import { PrismaClient } from '@prisma/client';

const prismaClientSingleton = () => {
    const localOnly = process.env.NODE_ENV === 'development' || process.env.NODE_ENV === 'test';
    if (localOnly && process.env.DIRECT_URL) databaseUrl(process.env.DIRECT_URL, true);
    const url = process.env.DATABASE_URL ? databaseUrl(process.env.DATABASE_URL, localOnly) : undefined;

    return new PrismaClient({
        datasources: {
            db: {
                url,
            },
        },
    });
};

declare global {
    var prisma: undefined | ReturnType<typeof prismaClientSingleton>;
}

const db = globalThis.prisma ?? prismaClientSingleton();

export default db;

if (process.env.NODE_ENV !== 'production') globalThis.prisma = db;
