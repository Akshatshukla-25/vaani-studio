import type { Prisma, PrismaClient } from "@vaani/database";
import type { UsageBalanceDto } from "@vaani/contracts";

type DbClient = PrismaClient | Prisma.TransactionClient;

export interface DetailedUsageBalance extends UsageBalanceDto {
  totalComputeMs: number;
}

export async function getUserUsageBalance(
  db: DbClient,
  userId: string,
): Promise<DetailedUsageBalance> {
  const [subscription, grouped] = await Promise.all([
    db.subscription.findUnique({ where: { userId } }),
    db.usageLedger.groupBy({
      by: ["kind"],
      where: { userId },
      _sum: {
        characters: true,
        computeMs: true,
      },
    }),
  ]);

  let granted = 0;
  let reserved = 0;
  let settled = 0;
  let refunded = 0;
  let totalComputeMs = 0;

  for (const row of grouped) {
    const chars = Math.max(0, row._sum.characters ?? 0);
    const compute = Math.max(0, row._sum.computeMs ?? 0);
    totalComputeMs += compute;

    switch (row.kind) {
      case "GRANT":
        granted += chars;
        break;
      case "RESERVE":
        reserved += chars;
        break;
      case "SETTLE":
        settled += chars;
        break;
      case "REFUND":
        refunded += chars;
        break;
    }
  }

  const monthlyCharQuota = subscription?.monthlyCharQuota ?? 0;
  const effectiveQuota = Math.max(monthlyCharQuota, granted);
  const activeReserved = Math.max(0, reserved - settled - refunded);
  const remainingChars = Math.max(0, effectiveQuota - settled - activeReserved);

  return {
    monthlyCharQuota,
    grantedChars: granted > 0 ? granted : monthlyCharQuota,
    usedChars: settled,
    reservedChars: activeReserved,
    remainingChars,
    totalComputeMs,
  };
}
