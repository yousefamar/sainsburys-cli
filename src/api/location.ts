import type { GroceriesClient } from "../client/http.js";

/** A Click & Collect point. Captured live 2026-12-17 from /gol-ui/click-and-collect/book. */
export interface CollectionLocation {
  /** Identifies the collection point; pass to listSlots({ locationUid }). */
  location_uid: string;
  name: string;
  /**
   * The store that picks the order. Several locations can share one (two neighbouring stores can
   * both answer the same number). It is the `store_identifier` for /slot/v2/slots and the
   * `new_store_number` when booking.
   */
  store_number: string;
  postcode: string;
  address1?: string;
  address2?: string;
  city?: string;
  county?: string;
  /** Miles from the searched postcode. */
  distance?: number;
  is_available?: boolean;
  [key: string]: unknown;
}

export interface CollectionLocationsResponse {
  controls?: {
    total_record_count?: number;
    returned_record_count?: number;
    page?: { active: number; first: number; last: number; size: number };
  };
  locations: CollectionLocation[];
}

export interface SearchCollectionLocationsArgs {
  postcode: string;
  /** 1-based. */
  pageNumber?: number;
  /** The SPA uses 10 (5 behind a feature flag). */
  pageSize?: number;
}

/** Click & Collect points nearest a postcode, closest first. */
export async function searchCollectionLocations(
  client: GroceriesClient,
  args: SearchCollectionLocationsArgs,
): Promise<CollectionLocationsResponse> {
  return client.request<CollectionLocationsResponse>(
    "/groceries-api/gol-services/location/v1/location/click-and-collect",
    {
      query: {
        postcode: args.postcode,
        page_number: String(args.pageNumber ?? 1),
        page_size: String(args.pageSize ?? 10),
      },
    },
  );
}
