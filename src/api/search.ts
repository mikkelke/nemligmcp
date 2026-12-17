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
  availability: { type: string };
  isFavorite: boolean;
}

interface ProductPage {
  searchResult: {
    items: { product?: Product }[];
    productsTotalCount: number;
    recipesTotalCount: number;
  };
}

export interface SearchParams {
  query: string;
  take?: number;
  skip?: number;
  recipeCount?: number;
}

function searchProduct(p: Product): SearchProduct {
  return {
    Id: p.id,
    Name: p.title,
    Description: p.description,
    Url: `/produkt/${p.id}`,
    Price: p.price / 100,
    UnitPrice: p.pricePerUnit ? `${p.pricePerUnit.value / 100} kr./${p.unitOfMeasure ?? "stk."}` : undefined,
    Favorite: p.isFavorite,
    Availability: {
      Type: p.availability.type,
      IsAvailableInStock: p.availability.type === "Available",
      IsDeliveryAvailable: p.availability.type === "Available",
    },
  };
}

export async function searchProducts(
  client: ApiClient,
  { query, take = 20, skip = 0, recipeCount = 3 }: SearchParams,
): Promise<SearchResponse> {
  const products: Product[] = [];
  let offset = 0;
  let total: number;
  let recipesTotal: number;
  // The gateway counts ad cards in offsets and reorders deep pages under the default sort.
  do {
    // Allow room for the four standard ad cards. Extra cards trigger another batch.
    const size = Math.min(500, skip + take - products.length + 4);
    const { searchResult } = await client.call<ProductPage>(`${CATALOG}/v2/web/search/products`, {
      useCookies: false,
      query: { query, sort: "popularity", skip: offset, take: size },
    });
    total = searchResult.productsTotalCount;
    recipesTotal = searchResult.recipesTotalCount;
    for (const item of searchResult.items) {
      if (item.product) products.push(item.product);
    }
    offset += searchResult.items.length;
    if (searchResult.items.length < size) break;
  } while (products.length < Math.min(total, skip + take));

  const recipes = recipeCount
    ? await client.call<{ searchResult: { items: unknown[] } }>(`${CATALOG}/web/search/recipes`, {
        useCookies: false,
        query: { query, skip: 0, take: recipeCount },
      })
    : undefined;
  return {
    Products: { Products: products.slice(skip, skip + take).map(searchProduct), Start: skip, NumFound: total },
    ProductsNumFound: total,
    Recipes: recipes?.searchResult.items ?? [],
    RecipesNumFound: recipesTotal,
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

export async function getProductDetails(client: ApiClient, productUrl: string): Promise<unknown> {
  const url = new URL(productUrl, BASE_URL);
  const match = url.pathname.match(/^\/(?:(?:produkt\/|[\w-]+-)?(\d+)|(\d+)\/[\w-]+)\/?$/);
  if (!["www.nemlig.com", "nemlig.com"].includes(url.hostname) || !match) {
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
