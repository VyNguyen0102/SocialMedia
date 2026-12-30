import { randomUUID } from 'node:crypto';
import {
  isProductValid,
  PRODUCT_FIELDS,
  type Product,
  type ProductInput,
} from '../../shared/maker/product';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface ProductsRepository {
  /** Last changed first. */
  list(): Product[];
  /** Returns the id. */
  save(input: ProductInput): string;
  delete(id: string): void;
}

export function createProductsRepository(getDb: () => Db): ProductsRepository {
  return {
    list: () =>
      getDb()
        .prepare<[], Product>(
          `SELECT id, name, highlights, audience, problem, offer FROM products
           ORDER BY updated_at DESC, rowid DESC`,
        )
        .all(),

    save(input) {
      if (!isProductValid(input)) throw new CodedError('INVALID_PRODUCT', 'Product is not valid');
      const values = PRODUCT_FIELDS.map((field) => input[field].trim());
      const time = new Date().toISOString();
      if (input.id === null) {
        const id = randomUUID();
        getDb()
          .prepare('INSERT INTO products VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, ...values, time, time);
        return id;
      }
      const { changes } = getDb()
        .prepare(
          `UPDATE products SET name = ?, highlights = ?, audience = ?, problem = ?, offer = ?,
             updated_at = ? WHERE id = ?`,
        )
        .run(...values, time, input.id);
      if (changes === 0) throw new CodedError('NOT_FOUND', 'Product not found');
      return input.id;
    },

    delete: (id) => void getDb().prepare('DELETE FROM products WHERE id = ?').run(id),
  };
}
