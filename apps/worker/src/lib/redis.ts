export function parseRedisConnectionOptions(redisUrl: string) {
  const parsed = new URL(redisUrl);
  const dbStr = parsed.pathname.replace(/^\//, "");
  const db = dbStr ? Number.parseInt(dbStr, 10) : 0;
  return {
    host: parsed.hostname || "127.0.0.1",
    port: parsed.port ? Number.parseInt(parsed.port, 10) : 6379,
    username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    db: Number.isNaN(db) ? 0 : db,
    tls: parsed.protocol === "rediss:" ? {} : undefined,
    maxRetriesPerRequest: null as null,
    enableReadyCheck: false,
  };
}
