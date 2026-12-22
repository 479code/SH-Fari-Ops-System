/**
 * reset.ts — wipe the database and start completely fresh.
 *
 *   bun run db:reset -- --confirm <DATABASE_NAME>
 *
 * Drops EVERY table in the configured database (all stations, tanks, pumps,
 * users, transactions, audit log and the migration history), re-applies the
 * migrations, then runs the core seed: permissions, system roles, products,
 * default settings and one administrator account.
 *
 * Irreversible. It refuses to run unless --confirm names the exact database
 * from .env, so it cannot be fired at the wrong database by accident.
 * Take a backup first (mariadb-dump) and stop the API while it runs.
 */
import { sql } from "drizzle-orm";
import { env } from "../config/env.ts";
import { logger } from "../utils/logger.ts";
import { closeDb, db, selectRows } from "./client.ts";
import { runMigrations } from "./migrate.ts";
import { seedCore } from "./seed.ts";

const args = process.argv.slice(2);
const confirmed = args[args.indexOf("--confirm") + 1];

if (args.indexOf("--confirm") === -1 || confirmed !== env.DATABASE_NAME) {
  console.error(
    `\nThis permanently deletes ALL data in database "${env.DATABASE_NAME}".\n` +
      `To proceed, run:\n  bun run db:reset -- --confirm ${env.DATABASE_NAME}\n`,
  );
  process.exit(1);
}

try {
  const tables = await selectRows<{ name: string }>(
    db,
    sql`SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'`,
  );
  console.log(`\nDropping ${tables.length} tables from "${env.DATABASE_NAME}"…`);
  await db.execute(sql`SET FOREIGN_KEY_CHECKS = 0`);
  for (const t of tables) await db.execute(sql.raw(`DROP TABLE IF EXISTS \`${t.name.replace(/`/g, "")}\``));
  await db.execute(sql`SET FOREIGN_KEY_CHECKS = 1`);

  console.log("Applying migrations…");
  await runMigrations();

  console.log("Seeding roles, permissions, products, settings and the administrator…");
  const result = await seedCore();

  const username = env.SEED_ADMIN_USERNAME.toLowerCase();
  console.log(
    `\nDone. The system is empty and ready for setup.\n` +
      `Administrator: "${username}"` +
      (result.generatedPassword ? `, temporary password: ${result.generatedPassword}` : " (password from SEED_ADMIN_PASSWORD)") +
      `\nIt must be changed at first sign-in. Then register stations, tanks, pumps and users from Station setup.\n`,
  );
  logger.info("database reset complete", { tablesDropped: tables.length });
  await closeDb();
  process.exit(0);
} catch (err) {
  logger.error("database reset failed", { err });
  console.error(`\nReset failed: ${(err as Error).message}\nRestore from your backup if the database is left incomplete.\n`);
  await closeDb();
  process.exit(1);
}
