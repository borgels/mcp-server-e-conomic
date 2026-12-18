// Every field of a write tool's input has a short Danish title: a host shows it to the person on the card for the
// change, so the card never falls back to a key such as customerNumber. A field with fixed values (enum) explains each
// value in its description, so the value can be shown as text.
import { describe, expect, it } from 'vitest';
import { economicGatewayTools, economicToolCatalog } from '../src/gateway.js';

type Schema = Record<string, unknown>;

interface Field {
  path: string;
  schema: Schema;
}

function asSchema(value: unknown): Schema | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Schema) : undefined;
}

/** Every field in a schema: the properties of each object, also inside arrays and nested objects. */
function fieldsOf(schema: unknown, path: string): Field[] {
  const node = asSchema(schema);
  if (!node) return [];
  const found: Field[] = [];
  const properties = asSchema(node.properties);
  if (properties) {
    for (const [name, nested] of Object.entries(properties)) {
      const field = asSchema(nested) ?? {};
      found.push({ path: `${path}.${name}`, schema: field });
      found.push(...fieldsOf(field, `${path}.${name}`));
    }
  }
  if (node.items) found.push(...fieldsOf(node.items, `${path}[]`));
  return found;
}

const writeTools = economicGatewayTools.filter(tool => tool.riskLevel !== 'read');

describe('field titles on the write tools', () => {
  it('has write tools to check', () => {
    expect(writeTools.length).toBeGreaterThan(30);
    expect(writeTools.map(tool => tool.name)).toEqual(
      expect.arrayContaining(['create_draft_invoice', 'register_payment', 'upsert_customer', 'register_payments', 'delete_time_entry']),
    );
  });

  it('gives every field of every write tool a short title', () => {
    const missing: string[] = [];
    for (const tool of writeTools) {
      const fields = fieldsOf(tool.inputSchema, tool.name);
      expect(fields.length, tool.name).toBeGreaterThan(0);
      for (const { path, schema } of fields) {
        const title = schema.title;
        if (typeof title !== 'string' || title.trim() === '') missing.push(path);
        else {
          expect(title.length, path).toBeLessThanOrEqual(40);
          expect(title, path).toBe(title.trim());
          // A title is a word for people, never the field's key.
          expect(title, path).not.toBe(path.split('.').pop());
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps the titles in the catalog, also in the rows of a batch tool', () => {
    for (const tool of economicToolCatalog.filter(entry => entry.riskLevel !== 'read')) {
      const missing = fieldsOf(tool.inputSchema, tool.name).filter(({ schema }) => typeof schema.title !== 'string');
      expect(missing.map(field => field.path)).toEqual([]);
    }
    const payments = economicGatewayTools.find(tool => tool.name === 'register_payments')!;
    const rows = asSchema(asSchema(asSchema(payments.inputSchema.properties)?.items)?.items);
    expect(asSchema(asSchema(rows?.properties)?.amount)?.title).toBe('Beløb');
  });

  it('explains every fixed value of a write tool field in its description', () => {
    for (const tool of writeTools) {
      for (const { path, schema } of fieldsOf(tool.inputSchema, tool.name)) {
        if (!Array.isArray(schema.enum)) continue;
        const description = schema.description;
        expect(typeof description, path).toBe('string');
        for (const value of schema.enum) {
          expect(description as string, `${path}: ${String(value)}`).toContain(String(value));
        }
      }
    }
  });

  it('uses the Danish words for the common fields', () => {
    const field = (toolName: string, name: string): Schema | undefined => {
      const tool = economicGatewayTools.find(candidate => candidate.name === toolName)!;
      return asSchema(asSchema(tool.inputSchema.properties)?.[name]);
    };
    expect(field('create_draft_invoice', 'customerNumber')?.title).toBe('Kundenummer');
    expect(field('create_draft_invoice', 'date')?.title).toBe('Fakturadato');
    expect(field('create_draft_quote', 'date')?.title).toBe('Tilbudsdato');
    expect(field('update_draft_order', 'dueDate')?.title).toBe('Forfaldsdato');
    expect(field('register_payment', 'amount')?.title).toBe('Beløb');
    expect(field('upsert_customer', 'name')?.title).toBe('Navn');
  });
});
