import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { errorStatus, inputSchemas, outputSchemas, scopes, type Operation } from '../src/plugin/contract.ts';
import { routes } from '../src/plugin/rest.ts';

const descriptions: Record<Operation, string> = {
  preview: 'Plan one product and market. Only the signed-in review page can start a run.',
  research: 'Read the current state and source results without starting or retrying a run.',
  compare: 'Compare two or three distinct options, first as baseline. An estimate requires two sellers.',
  brief: 'Recheck a comparison and show the reasons, most important unknown and next step.',
};
const json = (schema: unknown) => ({ 'application/json': { schema } });
// A body over the size limit is invalid input with its own status.
const errors = [...Object.entries(errorStatus), ['invalid_input', 413] as const].sort((a, b) => a[1] - b[1]);
const statuses = [...new Set(errors.map(([, status]) => status))];
const responses = Object.fromEntries(statuses.map(status => {
  const codes = errors.filter(([, http]) => http === status).map(([code]) => code);
  return ['Error' + status, {
    description: codes.join(' or '),
    ...(status === 401 && { headers: { 'WWW-Authenticate': { schema: { type: 'string' } } } }),
    content: json({ type: 'object', required: ['error'], additionalProperties: false,
      properties: { error: { type: 'string', enum: codes } } }),
  }];
}));
const failures = Object.fromEntries(statuses.map(status => [status, { $ref: '#/components/responses/Error' + status }]));

const schemas: Record<string, unknown> = {};
const names = new Map<z.ZodType, string>();
function content(schema: z.ZodType, name: string) {
  // Comparison and brief currently share the same output schema.
  if (!names.has(schema)) {
    schemas[name] = z.toJSONSchema(schema);
    names.set(schema, name);
  }
  return json({ $ref: '#/components/schemas/' + names.get(schema) });
}

const paths = Object.fromEntries((Object.keys(routes) as Operation[]).map(op => {
  const name = op[0].toUpperCase() + op.slice(1);
  return [routes[op], { post: {
    operationId: 'commerce_' + op, summary: descriptions[op],
    security: [{ commerce: [] }], 'x-required-scope': scopes[op], 'x-sdk-method': op,
    requestBody: { required: true, content: content(inputSchemas[op], name + 'Input') },
    responses: {
      200: { description: 'Version 1 result', content: content(outputSchemas[op], name + 'Result') },
      ...failures,
    },
  } }];
}));

const document = JSON.stringify({
  openapi: '3.1.0',
  info: {
    title: 'Product.ai Commerce private pilot', version: '1.0.0',
    description: 'Use the deployment HTTPS origin. Additional product, privacy and evidence rules apply at runtime.',
  },
  paths,
  components: {
    securitySchemes: { commerce: { type: 'http', scheme: 'bearer',
      description: 'Short-lived OAuth access token for the registered REST client and this deployment’s /v1 resource.' } },
    schemas, responses,
  },
}, null, 2) + '\n';

const file = new URL('../docs/plugin/openapi.json', import.meta.url);
if (process.argv.includes('--check')) {
  if (await readFile(file, 'utf8') !== document) throw new Error('Run node scripts/plugin-openapi.ts to update OpenAPI.');
} else {
  await mkdir(new URL('.', file), { recursive: true });
  await writeFile(file, document);
}
