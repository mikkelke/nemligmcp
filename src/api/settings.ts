import { BASE_URL } from "../config.js";
import type { ApiClient } from "./client.js";
import type { SearchContext } from "../types/nemlig.js";

interface AppSettings {
  CombinedProductsAndSitecoreTimestamp?: string;
}

export async function fetchSearchContext(client: ApiClient): Promise<SearchContext> {
  const appSettings = await client.call<AppSettings>(
    `${BASE_URL}/webapi/v2/AppSettings/Website`,
  );

  // Use tomorrow at 08:00 UTC as a catalog estimate, independent of any reserved delivery.
  const tomorrow = new Date();
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  return {
    timestamp: appSettings?.CombinedProductsAndSitecoreTimestamp ?? "",
    timeslotUtc: tomorrow.toISOString().slice(0, 10).replaceAll("-", "") + "08-60-600",
    deliveryZoneId: client.session.deliveryZoneId || "1",
    userId: client.session.userId,
  };
}
