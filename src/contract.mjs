import document from '../orchestrator.schema.json' with { type: 'json' };

/**
 * @typedef {{
 *   $ref?: string, type?: string, const?: unknown, enum?: unknown[],
 *   anyOf?: Schema[], properties?: Record<string, Schema>, required?: string[],
 *   additionalProperties?: boolean, items?: Schema, uniqueItems?: boolean,
 *   minItems?: number, maxItems?: number, minimum?: number, maximum?: number,
 *   minLength?: number, maxLength?: number, pattern?: string
 * }} Schema
 * @typedef {'workItem' | 'plan' | 'state' | 'evidence' | 'control' | 'skillCatalog' | 'skillRoutingPolicy' | 'skillRouteRequest'} ContractKind
 */

/** @type {Record<string, Schema>} */
const definitions = document.$defs;
const kinds = new Set(['workItem', 'plan', 'state', 'evidence', 'control', 'skillCatalog', 'skillRoutingPolicy', 'skillRouteRequest']);
const keywords = new Set([
  '$ref', 'type', 'const', 'enum', 'anyOf', 'properties', 'required',
  'additionalProperties', 'items', 'uniqueItems', 'minItems', 'maxItems',
  'minimum', 'maximum', 'minLength', 'maxLength', 'pattern'
]);

/** @param {Schema} schema */
function checkSchema(schema) {
  if (Object.keys(schema).some((key) => !keywords.has(key)) ||
      (schema.$ref && (!schema.$ref.startsWith('#/$defs/') ||
        !Object.hasOwn(definitions, schema.$ref.slice(8))))) {
    throw new Error('Unsupported contract schema');
  }
  for (const child of Object.values(schema.properties ?? {})) checkSchema(child);
  for (const child of schema.anyOf ?? []) checkSchema(child);
  if (schema.items) checkSchema(schema.items);
}
for (const definition of Object.values(definitions)) checkSchema(definition);

/**
 * Accept only bounded JSON data, not getters, inherited fields or executable objects.
 * @param {unknown} value
 * @param {{ remaining: number }} budget
 * @param {number} depth
 * @returns {boolean}
 */
function isJsonData(value, budget, depth = 0) {
  if (--budget.remaining < 0 || depth > 16) return false;
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value === 'string') return value.length <= 4000;
  if (typeof value !== 'object') return false;
  const array = Array.isArray(value);
  if (array ? value.length > 1000 || Object.getPrototypeOf(value) !== Array.prototype :
    Object.getPrototypeOf(value) !== Object.prototype) return false;
  if (Object.getOwnPropertySymbols(value).length) return false;
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (array && Object.keys(descriptors).length !== value.length + 1) return false;
  return Object.entries(descriptors).every(([key, descriptor]) => {
    if (array && key === 'length') return true;
    if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) return false;
    return !['__proto__', 'constructor', 'prototype'].includes(key) &&
      descriptor.enumerable && Object.hasOwn(descriptor, 'value') &&
      isJsonData(descriptor.value, budget, depth + 1);
  });
}

/** @param {unknown} value @returns {string} */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJson(entry)}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

/** @param {Schema} schema @param {unknown} value @returns {boolean} */
function matches(schema, value) {
  if (schema.$ref) return matches(definitions[schema.$ref.slice(8)], value);
  if (schema.anyOf && !schema.anyOf.some((child) => matches(child, value))) return false;
  if (Object.hasOwn(schema, 'const') && value !== schema.const) return false;
  if (schema.enum && !schema.enum.includes(value)) return false;
  switch (schema.type) {
    case 'null': return value === null;
    case 'boolean': return typeof value === 'boolean';
    case 'integer':
      return typeof value === 'number' && Number.isSafeInteger(value) &&
        value >= (schema.minimum ?? -Infinity) && value <= (schema.maximum ?? Infinity);
    case 'string':
      return typeof value === 'string' &&
        [...value].length >= (schema.minLength ?? 0) &&
        [...value].length <= (schema.maxLength ?? Infinity) &&
        (!schema.pattern || new RegExp(schema.pattern, 'u').test(value));
    case 'array':
      return Array.isArray(value) &&
        value.length >= (schema.minItems ?? 0) && value.length <= (schema.maxItems ?? Infinity) &&
        (!schema.uniqueItems || new Set(value.map(canonicalJson)).size === value.length) &&
        (!schema.items || value.every((entry) => matches(schema.items ?? {}, entry)));
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
      const properties = schema.properties ?? {};
      return (schema.required ?? []).every((key) => Object.hasOwn(value, key)) &&
        Object.entries(value).every(([key, entry]) =>
          Object.hasOwn(properties, key) ? matches(properties[key], entry) :
            schema.additionalProperties !== false);
    }
    case undefined: return true;
    default: throw new Error('Unsupported contract schema');
  }
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** @param {Record<string, unknown>} value */
function validDependencies(value) {
  const dependencies = value.dependencies;
  if (!Array.isArray(dependencies)) return true;
  const ids = dependencies.map((dependency) => isRecord(dependency) ? dependency.issueNumber : null);
  return new Set(ids).size === ids.length && !ids.includes(value.issueNumber);
}

/** @param {string} kind @param {unknown} value */
function validRelationships(kind, value) {
  if (!isRecord(value)) return false;
  if (kind === 'workItem' && Array.isArray(value.prerequisites) &&
      value.prerequisites.includes(value.issueNumber)) return false;
  if (!validDependencies(value)) return false;
  if (isRecord(value.binding) && !validDependencies(value.binding)) return false;
  if (kind === 'evidence') {
    if (value.kind === 'ci') return value.producer === 'trusted-ci';
    if (value.kind === 'review') return value.producer === 'copilot-review';
    return value.producer === 'independent-agent';
  }
  if (kind === 'skillCatalog' && Array.isArray(value.skills)) {
    const ids = value.skills.map((skill) => isRecord(skill) ? skill.id : null);
    return new Set(ids).size === ids.length;
  }
  return true;
}

/**
 * Validate structure and local relationships only; this does not authenticate
 * evidence, reserve resources, authorize actions or certify readiness.
 * @param {string} kind
 * @param {unknown} value
 */
export function assertContract(kind, value) {
  if (!kinds.has(kind)) throw new Error('Unsupported contract kind');
  if (!isJsonData(value, { remaining: 10000 }) ||
      !matches(definitions[kind], value) || !validRelationships(kind, value)) {
    throw new Error(`Invalid ${kind} contract`);
  }
}

/** @param {string} kind @param {unknown} value @returns {string} */
export function serializeContract(kind, value) {
  assertContract(kind, value);
  return canonicalJson(value);
}

/**
 * Bound untrusted serialized input before allocating its object graph.
 * Network adapters must also cap response bodies before buffering them.
 * @param {string} kind @param {unknown} text @returns {unknown}
 */
export function parseContract(kind, text) {
  if (!kinds.has(kind)) throw new Error('Unsupported contract kind');
  if (typeof text !== 'string' || text.length > 262144) {
    throw new Error('Invalid serialized contract');
  }
  /** @type {unknown} */
  let value;
  let malformed = false;
  try {
    value = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    malformed = true;
  }
  if (malformed) throw new Error('Invalid serialized contract');
  assertContract(kind, value);
  return value;
}
