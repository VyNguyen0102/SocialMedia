/** The part of JSON Schema that the tools use. */
export type Schema =
  | { type: 'string'; description?: string; enum?: readonly string[]; maxLength?: number }
  | { type: 'integer'; description?: string; minimum?: number; maximum?: number }
  | { type: 'array'; description?: string; items: Schema; minItems?: number; maxItems?: number }
  | ObjectSchema;

export interface ObjectSchema {
  type: 'object';
  description?: string;
  properties: Record<string, Schema>;
  required?: readonly string[];
}

/** What is wrong with the value, in words for the AI, or null. */
export function findProblem(schema: Schema, value: unknown, path = 'arguments'): string | null {
  switch (schema.type) {
    case 'string':
      if (typeof value !== 'string') return `${path} must be a string`;
      if (schema.enum && !schema.enum.includes(value)) {
        return `${path} must be one of: ${schema.enum.join(', ')}`;
      }
      return schema.maxLength !== undefined && value.length > schema.maxLength
        ? `${path} must have at most ${String(schema.maxLength)} characters`
        : null;
    case 'integer': {
      const { minimum = -Infinity, maximum = Infinity } = schema;
      return Number.isInteger(value) && (value as number) >= minimum && (value as number) <= maximum
        ? null
        : `${path} must be a whole number from ${String(minimum)} to ${String(maximum)}`;
    }
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be a list`;
      const { minItems = 0, maxItems = Infinity } = schema;
      if (value.length < minItems || value.length > maxItems) {
        return `${path} must have ${String(minItems)} to ${String(maxItems)} items`;
      }
      for (const [index, item] of value.entries()) {
        const problem = findProblem(schema.items, item, `${path}[${String(index)}]`);
        if (problem) return problem;
      }
      return null;
    }
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        return `${path} must be an object`;
      }
      for (const name of schema.required ?? []) {
        if (!Object.hasOwn(value, name)) return `${path}.${name} is missing`;
      }
      for (const [name, item] of Object.entries(value)) {
        const property = Object.hasOwn(schema.properties, name) && schema.properties[name];
        if (!property) return `${path}.${name} is not known`;
        const problem = findProblem(property, item, `${path}.${name}`);
        if (problem) return problem;
      }
      return null;
    }
  }
}
