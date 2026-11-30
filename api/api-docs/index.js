// OpenAPI spec composer — combines all schema modules into the full spec.
import { baseComponents } from './schemas/base.js';
import { errorSchemas } from './schemas/errors.js';
import { entitySchemas } from './schemas/entities.js';
import { settlementSchemas } from './schemas/settlements.js';
import { reportSchemas } from './schemas/reports.js';
import { complianceSchemas, dpdpSchemas } from './schemas/compliance.js';
import { approvalSchemas } from './schemas/approvals.js';

/** Merge all schema modules into a single components object. */
function mergeSchemas(...modules) {
  const result = { securitySchemes: {}, schemas: {} };
  for (const mod of modules) {
    if (mod.securitySchemes) Object.assign(result.securitySchemes, mod.securitySchemes);
    if (mod.schemas) Object.assign(result.schemas, mod.schemas);
  }
  return result;
}

const allComponents = mergeSchemas(
  baseComponents,
  errorSchemas,
  entitySchemas,
  settlementSchemas,
  reportSchemas,
  complianceSchemas,
  dpdpSchemas,
  approvalSchemas,
);

const spec = {
  openapi: '3.0.3',
  info: {
    title: 'Chitragupta API',
    description: 'Business expense tracking and compliance API — multi-tenant, EdDSA JWT auth, real-time settlements',
    version: '2.0.0',
  },
  servers: [
    { url: 'https://chitragupta.vayalabs.in', description: 'Production' },
    { url: 'http://localhost:5173', description: 'Development' },
  ],
  components: allComponents,
  paths: {},
};

/** Auto-generate paths from registered Hono routes. */
function generatePathsFromApp(app) {
  const paths = {};
  for (const route of app.routes) {
    const path = route.path;
    const method = route.method.toLowerCase();
    if (!paths[path]) paths[path] = {};
    paths[path][method] = {
      summary: `${method.toUpperCase()} ${path}`,
      responses: { '200': { description: 'Success' } },
    };
  }
  return paths;
}

export function registerApiDocs(app) {
  // Attach the full spec to the app for /openapi.json endpoint
  app.get('/openapi.json', (c) => {
    const fullSpec = { ...spec, paths: generatePathsFromApp(app) };
    return c.json(fullSpec);
  });

  // Serve Swagger UI at /docs
  app.get('/docs', (c) => {
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Chitragupta API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    SwaggerUIBundle({
      url: '/openapi.json',
      dom_id: '#swagger-ui',
      presets: [SwaggerUIBundle.presets.apis],
      layout: 'BaseLayout',
    });
  </script>
</body>
</html>`;
    return c.html(html);
  });

  // Serve Scalar API Reference at /scalar
  app.get('/scalar', (c) => {
    const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Chitragupta API Reference</title>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
</head>
<body>
  <script
    id="api-reference"
    data-url="/openapi.json"
    data-configuration='{"theme": "default", "layout": "modern"}'
  ></script>
  <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
</body>
</html>`;
    return c.html(html);
  });
}

export { spec };