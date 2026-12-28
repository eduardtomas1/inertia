import type { DatabaseMigrationDefinition } from "./catalog";

export const WATCHER_LIVE_DELIVERY_SCHEMA_VERSION = 144;

export const watcherLiveDeliveryMigration: DatabaseMigrationDefinition = {
  name: "PersistWatcherLiveDelivery",
  up: `
    ALTER TABLE watcher_links ADD COLUMN steer_during_turn INTEGER NOT NULL DEFAULT 0
      CHECK (steer_during_turn IN (0, 1) AND (steer_during_turn = 0 OR delivery = 'auto'));
  `,
};
