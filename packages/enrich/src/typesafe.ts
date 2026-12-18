import { TypeSafeClient, type Fetch } from "@typesafe-ai/sdk";

export type Judge = Pick<TypeSafeClient, "systemOne">;

export interface TypeSafeOptions {
  apiKey: string;
  fetch?: Fetch;
}

export function createTypeSafe(options: TypeSafeOptions): Judge {
  return new TypeSafeClient({
    apiKey: options.apiKey,
    fetch: options.fetch,
    timeout: 30_000,
  });
}
