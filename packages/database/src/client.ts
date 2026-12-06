import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  __vaaniPrisma?: PrismaClient;
};

export const prisma: PrismaClient =
  globalForPrisma.__vaaniPrisma ??
  new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["warn", "error"]
        : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.__vaaniPrisma = prisma;
}

export async function disconnectPrisma(): Promise<void> {
  await prisma.$disconnect();
}
