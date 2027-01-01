// Base OpenAPI components — extracted from api-docs.js

export const baseComponents = {
  securitySchemes: {
    bearerAuth: {
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description: 'EdDSA JWT (Ed25519) signed by rotating keys',
    },
  },
  schemas: {},
};