import 'reflect-metadata';
import { createApiApp } from './app.js';
import { ConfigError, loadConfig } from './config/env.js';
import { createStandaloneSecretBox } from './crypto/index.js';
import { runMigrate } from './db/run-migrate.js';
import { createLogger } from './logging/logger.js';
import {
  captureError,
  flushErrorReporting,
  initErrorReporting,
  initTracing,
  onScrape,
  setDbPool,
  shutdownTracing,
  startOpsServer,
} from './observability/index.js';
import { DependencyStatusService } from './health/dependency-status.js';
import { runSchedulerRole } from './roles/scheduler.js';
import { runWorkerRole } from './roles/worker.js';
import { IdentityDb } from './identity/index.js';
import { seedDemoData } from './seed/seed.js';
import { TenancyService } from './tenancy/index.js';
import { getVersionInfo } from './version.js';

/**
 * One image, many roles: `node dist/main.js <api|worker|scheduler|migrate>`.
 * The role can also come from APP_ROLE; the command-line argument wins.
 */
async function main(): Promise<void> {
  const config = loadConfig({ ...process.env, APP_ROLE: process.argv[2] ?? process.env.APP_ROLE });
  const logger = createLogger(config);
  const tracing = initTracing({
    endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
    serviceName: config.OTEL_SERVICE_NAME,
    role: config.APP_ROLE,
  });
  if (tracing) logger.info('OpenTelemetry tracing enabled');
  // M6-MON-01: error tracking (GlitchTip) when SENTRY_DSN is set; a crash is reported and flushed, then the process
  // still exits with 1 as it would without it.
  if (
    initErrorReporting({
      dsn: config.SENTRY_DSN,
      environment: config.SENTRY_ENVIRONMENT ?? config.NODE_ENV,
      release: getVersionInfo(config).version,
      role: config.APP_ROLE,
    })
  ) {
    logger.info('error tracking enabled');
    const crash = (kind: string) => (err: unknown) => {
      logger.fatal({ err }, kind);
      captureError(err, { level: 'fatal', tags: { kind } });
      void flushErrorReporting(2_000).finally(() => process.exit(1));
    };
    process.on('uncaughtException', crash('uncaughtException'));
    process.on('unhandledRejection', crash('unhandledRejection'));
  }
  if (config.APP_ROLE === 'api' && !config.SESSION_COOKIE_SECURE) {
    logger.warn(
      'SESSION_COOKIE_SECURE=false: the session cookie is "at_session" WITHOUT the Secure flag so sign-in works over plain HTTP from a LAN address. Local development only; production refuses this and needs HTTPS.',
    );
  }
  process.once('beforeExit', () => void shutdownTracing());

  switch (config.APP_ROLE) {
    case 'api': {
      const app = await createApiApp(config);
      // /metrics lives on its own internal port, never on the public listener. Hooks can only be
      // added before the server listens.
      if (config.OPS_ENABLED) {
        // M6-MON-01 (AUDIT B.117): `/status`, every dependency in detail (database, sign-in database, jobs and the
        // worker's last job, storage, mail), internal only; its gauges are refreshed on each scrape (cached 30 s).
        const dependencies = app.get(DependencyStatusService);
        const ops = await startOpsServer(
          { host: config.OPS_HOST, port: config.OPS_PORT },
          { routes: { '/status': async () => ({ body: await dependencies.status() }) } },
        );
        const tenancy = app.get(TenancyService);
        onScrape(() => setDbPool(tenancy.poolStats()));
        onScrape(async () => void (await dependencies.status()));
        app
          .getHttpAdapter()
          .getInstance()
          .addHook('onClose', async () => ops.close());
        logger.info({ ops_port: ops.port }, 'ops server listening (/metrics)');
      }
      await app.listen({ port: config.PORT, host: config.HOST });
      return; // the HTTP server keeps the process alive; shutdown hooks handle SIGTERM
    }
    case 'worker':
      await runWorkerRole(config, logger);
      await Promise.all([shutdownTracing(), flushErrorReporting()]);
      return process.exit(0); // graceful shutdown finished; do not wait for stray handles
    case 'scheduler':
      await runSchedulerRole(config, logger);
      await Promise.all([shutdownTracing(), flushErrorReporting()]);
      return process.exit(0);
    case 'migrate': {
      const { applied, partitionsCreated } = await runMigrate(
        config.MIGRATOR_DATABASE_URL!,
        logger,
        config.JOBS_SCHEMA,
      );
      logger.info(
        { applied, partitionsCreated },
        applied.length ? 'migrations applied' : 'no pending migrations',
      );
      if (config.SEED_DEMO_DATA) {
        // Dev only (refused in production). Seeds as the owner role: FORCE RLS still binds it, the
        // tenant context is set per transaction exactly like the runtime path. The sign-in rows go through a
        // second pool of the same owner connection string (ED-61: never in the tenant transaction).
        const tenancy = new TenancyService({
          connectionString: config.MIGRATOR_DATABASE_URL!,
          poolMax: 2,
          applicationName: 'assettracker-seed',
        });
        const identity = new IdentityDb(
          new TenancyService({
            connectionString: config.MIGRATOR_DATABASE_URL!,
            poolMax: 2,
            applicationName: 'assettracker-seed-identity',
          }),
        );
        try {
          const { tenants } = await seedDemoData(
            { tenancy, identity },
            {
              nodeEnv: config.NODE_ENV,
              secretBox: createStandaloneSecretBox(config, (m) => logger.warn(m)),
              logger: { info: (msg) => logger.info(msg) },
            },
          );
          logger.info({ tenants }, 'demo data ready');
        } finally {
          await tenancy.onModuleDestroy();
          await identity.close();
        }
      }
      return;
    }
  }
}

main().catch((err: unknown) => {
  if (err instanceof ConfigError) {
    console.error(err.message);
  } else {
    console.error(JSON.stringify({ level: 'fatal', msg: 'startup failed', err: String(err) }));
    if (err instanceof Error && err.stack) console.error(err.stack);
    // a failed start or migration (off without SENTRY_DSN, or when the config itself was refused)
    captureError(err, { level: 'fatal', tags: { kind: 'startup' } });
  }
  void flushErrorReporting(2_000).finally(() => process.exit(1));
});
