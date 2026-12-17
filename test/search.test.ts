import assert from "node:assert/strict";
import { it } from "node:test";
import { ApiClient } from "../src/api/client.js";
import { searchProducts } from "../src/api/search.js";
import { BASE_URL, GATEWAY_URL } from "../src/config.js";

it("searches with fresh catalog and session values without loading the homepage", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 31) });
  const client = new ApiClient({ hasCredentials: false });
  t.mock.method(client.session, "ensureSession", async () => {});
  const requests: URL[] = [];
  let version = 0;
  t.mock.method(globalThis, "fetch", async (url: string) => {
    if (url === `${BASE_URL}/webapi/v2/AppSettings/Website`) {
      return Response.json({ CombinedProductsAndSitecoreTimestamp: String(++version) });
    }
    requests.push(new URL(url));
    return Response.json({});
  });

  await searchProducts(client, { query: "nøddesteg" });
  client.session.deliveryZoneId = "3";
  client.session.userId = "42";
  await searchProducts(client, { query: "vegetarisk julesteg" });

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.origin + request.pathname, `${GATEWAY_URL}/searchgateway/api/search`);
    assert.equal(request.searchParams.get("timeslotUtc"), "2027010108-60-600");
  }
  const [first, second] = requests.map((request) => request.searchParams);
  assert.equal(first.get("timestamp"), "1");
  assert.equal(first.get("deliveryZoneId"), "1");
  assert.equal(first.has("includeFavorites"), false);
  assert.equal(second.get("timestamp"), "2");
  assert.equal(second.get("deliveryZoneId"), "3");
  assert.equal(second.get("includeFavorites"), "42");
});
