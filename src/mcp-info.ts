import manifest from '../package.json' with { type: 'json' };

// The provider request guard checks the exact identity sent by both MCP clients.
export const commerceInfo = Object.freeze({ name: manifest.name, version: manifest.version });
export const purchaseCaseInfo = Object.freeze({ name: 'productai-purchase-case', version: manifest.version });
