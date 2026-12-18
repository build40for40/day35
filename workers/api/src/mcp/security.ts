/** ChatGPT needs every tool to declare its security schemes, or it refuses the app for missing a browser setup URL. */
export const SIGNED_IN = { securitySchemes: [{ type: "oauth2", scopes: [] as string[] }] };
