import assert from "node:assert/strict";
import { it, type TestContext } from "node:test";
import { ApiClient } from "../src/api/client.js";
import { getProductDetails, searchProducts } from "../src/api/search.js";
import { GATEWAY_URL } from "../src/config.js";

const catalog = `${GATEWAY_URL}/productbff/api`;

function mockCatalog(t: TestContext, respond: (url: URL) => unknown) {
  const client = new ApiClient({ hasCredentials: false });
  t.mock.method(client.session, "ensureSession", async () => {});
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    return Response.json(respond(new URL(url)));
  });
  return client;
}

it("reads product offsets across ads and gateway batches without repeating the first page", async (t) => {
  const cards = Array.from({ length: 602 }, (_, i) => ({
    product: {
      id: String(5600937 + i), title: "Ost", price: 1436, availability: { type: "Available" },
      pricePerUnit: { value: 7180 }, unitOfMeasure: "Kg.",
    },
  }));
  const items = [...cards.slice(0, 7), ...Array(5).fill({ type: "adCard" }), ...cards.slice(7)];
  const client = mockCatalog(t, (url) => {
    assert.equal(url.origin + url.pathname, `${catalog}/v2/web/search/products`);
    const params = url.searchParams;
    assert.equal(params.get("query"), "ost");
    assert.equal(params.get("sort"), "popularity");
    const start = Number(params.get("skip"));
    const size = Number(params.get("take"));
    assert.ok(size > 0 && size <= 500);
    return { searchResult: { items: items.slice(start, start + Math.min(size, 250)), productsTotalCount: cards.length } };
  });
  const afterAds = await searchProducts(client, { query: "ost", skip: 7, take: 1, recipeCount: 0 });
  assert.deepEqual(afterAds.Products?.Products?.map(p => p.Id), [cards[7].product.id]);
  for (const skip of [0, 100, 497, 600, 602, 10000]) {
    const result = await searchProducts(client, { query: "ost", skip, take: 100, recipeCount: 0 });
    assert.equal(result.Products?.NumFound, cards.length);
    assert.equal(result.Products?.Start, skip);
    assert.deepEqual(result.Products?.Products?.map(p => p.Id),
      cards.slice(skip, skip + 100).map(card => card.product.id));
    if (skip === 0) {
      const first = result.Products?.Products?.[0];
      assert.deepEqual(first?.Catalog, cards[0].product);
      assert.equal(first?.Price, 14.36);
      assert.equal(first?.Url, "/produkt/5600937");
      assert.equal(first?.UnitPrice, "71.8 kr./Kg.");
    }
  }
});

it("keeps recipe results separate from product offsets", async (t) => {
  const client = mockCatalog(t, (url) => {
    if (url.pathname.endsWith("/products")) {
      return { searchResult: { items: [], productsTotalCount: 0, recipesTotalCount: 7 } };
    }
    assert.equal(url.origin + url.pathname, `${catalog}/web/search/recipes`);
    assert.equal(url.searchParams.get("take"), "1");
    assert.equal(url.searchParams.get("skip"), "0");
    return { searchResult: { items: [{ title: "Ostebrød" }], productsTotalCount: 0 } };
  });
  const result = await searchProducts(client, { query: "ost", skip: 100, recipeCount: 1 });
  assert.deepEqual(result.Products?.Products, []);
  assert.deepEqual(result.Recipes, [{ title: "Ostebrød" }]);
  assert.equal(result.RecipesNumFound, 7);
});

it("loads JSON details by product number for both old and current links", async (t) => {
  const details = { product: { id: "5600937", price: 4900, detailDeclaration: "Mælk" } };
  const client = mockCatalog(t, (url) => {
    assert.equal(url.href, `${catalog}/web/productDetails/5600937`);
    return details;
  });
  for (const url of ["lille-knas-ost-5600937", "/produkt/5600937", "5600937",
    "https://www.nemlig.com/5600937/lille-knas-ost?ref=123", "https://nemlig.com/lille-knas-ost-5600937/"]) {
    assert.deepEqual(await getProductDetails(client, url), details);
  }
});

it("rejects unrelated links before fetching and refuses mismatched detail responses", async (t) => {
  let calls = 0;
  const client = mockCatalog(t, () => {
    calls++;
    return { product: { id: "12345" } };
  });
  for (const url of ["http://", "/ost", "https://example.org/produkt/5600937"]) {
    await assert.rejects(getProductDetails(client, url), /Expected a nemlig.com product/);
  }
  assert.equal(calls, 0);
  await assert.rejects(getProductDetails(client, "5600937"), /Product 5600937 not found/);
});
