import { countCharacters } from '../posts/rules';

export const PRODUCT_FIELDS = ['name', 'highlights', 'audience', 'problem', 'offer'] as const;
export type ProductField = (typeof PRODUCT_FIELDS)[number];
/** The only facts a new post may use. */
export type ProductFacts = Record<ProductField, string>;

export interface Product extends ProductFacts {
  id: string;
}

export interface ProductInput extends ProductFacts {
  /** Null for a new product. */
  id: string | null;
}

export const NO_FACTS: ProductFacts = {
  ...{ name: '', highlights: '', audience: '', problem: '', offer: '' },
};

export const PRODUCT_LIMITS: Record<ProductField, number> = {
  ...{ name: 200, highlights: 2000, audience: 500, problem: 1000, offer: 500 },
};

export const isProductValid = (facts: ProductFacts): boolean =>
  facts.name.trim() !== '' &&
  PRODUCT_FIELDS.every((field) => countCharacters(facts[field]) <= PRODUCT_LIMITS[field]);
