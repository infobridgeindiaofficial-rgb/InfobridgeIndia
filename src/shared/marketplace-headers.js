// Shared header-normalization helper reused by marketplace import logic.
export const normalizeMarketplaceHeader=value=>String(value??'').toLowerCase().replace(/[_#./()-]+/g,' ').replace(/\s+/g,' ').trim();
