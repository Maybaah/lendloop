import { convexTest } from "convex-test";
import { api } from "./_generated/api";
import schema from "./schema";
import { modules } from "./test.setup";

export function setup() {
  return convexTest(schema, modules);
}

export type TestConvex = ReturnType<typeof setup>;

export async function signIn(t: TestConvex, name: string, role: "admin" | "user" = "user") {
  const as = t.withIdentity({
    subject: name.toLowerCase(),
    issuer: "https://test.clerk",
    givenName: name,
    email: `${name.toLowerCase()}@example.com`,
  });
  const userId = await as.mutation(api.users.store, {});
  if (role === "admin") await t.run((ctx) => ctx.db.patch(userId, { role: "admin" }));
  return { as, userId };
}

export function isoDay(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

export const drill = {
  name: "Cordless drill",
  category: "power_tools" as const,
  condition: "good" as const,
  description: "18V, two batteries",
};
