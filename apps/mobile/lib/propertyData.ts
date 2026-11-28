import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

export type AddressSuggestion = {
  placeId: string;
  description: string;
};

export type AttomValuation = {
  provider: string;
  methodology: string;
  value: number;
  low: number | null;
  high: number | null;
  confidence: number | null;
  eventDate: string | null;
  providerReference: string | number | null;
};

// Residential value returned by the property-data function (Zillow Zestimate,
// looked up through Zillapi). A single estimate, not an appraisal.
export type ZillapiValuation = {
  provider: 'Zillapi' | 'RentCast';
  methodology: 'zillow_zestimate' | 'rentcast_avm';
  value: number | null;
  low: number | null;
  high: number | null;
  confidence: number | null;
  zpid: string | null;
  taxAssessedValue: number | null;
  lastSoldPrice: number | null;
  beds: number | null;
  baths: number | null;
  livingArea: number | null;
  yearBuilt: number | null;
  homeType: string | null;
  // RentCast only: how many comparable sales were used, and the closest ones.
  comparableCount?: number;
  comparables?: Array<{
    address: string;
    price: number | null;
    distance: number | null;
    beds: number | null;
    baths: number | null;
    squareFootage: number | null;
    yearBuilt: number | null;
    correlation: number | null;
    listingType: string | null;
    daysOld: number | null;
  }>;
};

export type LightboxAssessment = {
  provider: 'LightBox' | 'Realie';
  methodology: 'assessor_reported_market_value' | 'lightbox_valuation_model' | 'assessed_value' | 'county_assessed_market_value';
  value: number | null;
  assessedValue: number | null;
  taxableValue: number | null;
  beds: number | null;
  baths: number | null;
  livingArea: number | null;
  yearBuilt: number | null;
  parcelId: string | null;
  zoning: string | null;
  propertyType: string | null;
  landUse: string | null;
  // County records from Realie (land, commercial, multifamily). The value is
  // the county's assessed value: a reference only, not a market value.
  acres?: number | null;
  buildingArea?: number | null;
  units?: number | null;
  modelValue?: number | null;
  compValue?: number | null;
};

export type VerifiedAddress = {
  street: string;
  city: string;
  state: string;
  zip: string;
  formattedAddress: string;
  latitude: number | null;
  longitude: number | null;
};

// supabase-js only sets `error.message` to a generic "non-2xx status code"
// string on a FunctionsHttpError -- the actual { error: "..." } body our
// edge function returns lives on `error.context` (the raw Response) and
// has to be parsed out explicitly, or every specific error message the
// function returns (bad address, invalid price, ATTOM/Google failures,
// pricing-tier rejections) is silently replaced with that generic string.
export const invokePropertyData = async <T>(body: Record<string, unknown>): Promise<T> => {
  if (!supabase) throw new Error('VaultKey is not connected to Supabase.');

  const { data, error } = await supabase.functions.invoke('property-data', { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const parsed = await error.context.json().catch(() => null);
      throw new Error(parsed?.error || error.message);
    }
    throw new Error(error.message);
  }
  if (data?.error) throw new Error(data.error);
  return data as T;
};

export const searchAddresses = async (input: string) => {
  const data = await invokePropertyData<{ suggestions: AddressSuggestion[] }>({
    action: 'autocomplete',
    input,
  });
  return data.suggestions;
};

export const getPropertyData = async (placeId: string, description: string, assetClass: string) =>
  invokePropertyData<{
    address: VerifiedAddress;
    zillapiMatched: boolean;
    zillapi: ZillapiValuation | null;
    lightboxMatched: boolean;
    lightbox: LightboxAssessment | null;
  }>({
    action: 'details',
    placeId,
    description,
    assetClass: assetClass.toLowerCase(),
  });
