import { randomUUID } from "node:crypto";
import { BASE_URL, GATEWAY_URL } from "../config.js";
import type { SearchProduct, SearchResponse } from "../types/nemlig.js";
import type { ApiClient } from "./client.js";
import { NemligError } from "./errors.js";

const CATALOG = `${GATEWAY_URL}/productbff/api`;

interface Product {
  id: string;
  title: string;
  description: string;
  price: number;
  pricePerUnit?: { value: number };
  unitOfMeasure?: string;
  availability?: { type: string };
  isFavorite: boolean;
}

interface SearchResult<T> {
  items: T[];
  productsTotalCount: number;
  recipesTotalCount: number;
}

export interface SearchParams {
  query: string;
  take?: number;
  skip?: number;
  recipeCount?: number;
}

function toSearchProduct(p: Product): SearchProduct {
  return {
    Id: p.id, Name: p.title, Url: `/produkt/${p.id}`, Description: p.description,
    Favorite: p.isFavorite, Availability: p.availability, Price: p.price / 100,
    UnitPrice: p.pricePerUnit && `${p.pricePerUnit.value / 100} kr./${p.unitOfMeasure ?? "stk."}`,
    Catalog: p,
  };
}

/** Count products separately from ad cards, which consume gateway offsets. */
export async function searchProducts(
  client: ApiClient,
  { query, take = 20, skip = 0, recipeCount = 3 }: SearchParams,
): Promise<SearchResponse> {
  async function search<T>(path: string, offset: number, size: number, sort?: string) {
    const response = await client.call<{ searchResult: SearchResult<T> }>(`${CATALOG}/${path}`, {
      useCookies: false, query: { query, sort, skip: offset, take: size },
    });
    const result = response?.searchResult;
    if (!Array.isArray(result?.items) || !Number.isInteger(result.productsTotalCount)) {
      throw new NemligError("Invalid catalog search response.");
    }
    return result;
  }

  const products: SearchProduct[] = [];
  let page: SearchResult<{ product?: Product }>;
  let offset = 0;
  let seen = 0;
  do {
    // Default ranking changes on deep pages. Allow room for the four usual ad cards.
    const size = Math.min(500, skip + take - seen + 4);
    page = await search("v2/web/search/products", offset, size, "popularity");
    if (skip >= page.productsTotalCount || !page.items.length) break;
    const before = seen;
    for (const { product } of page.items) {
      if (!product) continue;
      if (seen >= skip) products.push(toSearchProduct(product));
      if (++seen === skip + take) break;
    }
    if (seen === before) throw new NemligError("Catalog page contained no products.");
    offset += page.items.length;
  } while (seen < Math.min(page.productsTotalCount, skip + take));

  const recipes = recipeCount ? await search("web/search/recipes", 0, recipeCount) : undefined;
  return {
    Products: { Products: products, Start: skip, NumFound: page.productsTotalCount },
    ProductsNumFound: page.productsTotalCount,
    Recipes: recipes?.items ?? [],
    RecipesNumFound: page.recipesTotalCount,
    SearchQuery: query,
  };
}

/** Fast autocomplete suggestions + category hints. */
export async function quickSearch(client: ApiClient, query: string): Promise<unknown> {
  return client.call<unknown>(`${GATEWAY_URL}/searchgateway/api/quick`, {
    useCookies: false,
    query: { query, correlationId: randomUUID() },
  });
}

/** Accept current product paths, legacy slugs, numeric ids and their full URLs. */
export async function getProductDetails(client: ApiClient, productUrl: string): Promise<unknown> {
  const url = URL.canParse(productUrl, BASE_URL) && new URL(productUrl, BASE_URL);
  const match = url && url.pathname.match(/^\/(?:(?:produkt\/|[\w-]+-)?(\d+)|(\d+)\/[\w-]+)\/?$/);
  if (!match || !["www.nemlig.com", "nemlig.com"].includes(url.hostname)) {
    throw new NemligError("Expected a nemlig.com product URL or product number.");
  }
  const id = match[1] ?? match[2];
  const details = await client.call<{ product?: { id: string } }>(
    `${CATALOG}/web/productDetails/${id}`,
    { useCookies: false },
  );
  if (details?.product?.id !== id) throw new NemligError(`Product ${id} not found.`);
  return details;
}
