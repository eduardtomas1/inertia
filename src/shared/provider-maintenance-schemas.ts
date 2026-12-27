import { z } from "zod";

import { PROVIDER_MAINTENANCE_PROVIDER_IDS } from "./provider-maintenance";

export const providerMaintenanceProviderIdSchema = z.enum(
  PROVIDER_MAINTENANCE_PROVIDER_IDS,
);

export const providerMaintenanceOperationIdSchema = z.string().uuid();
