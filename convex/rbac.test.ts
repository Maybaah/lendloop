import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { drill, isoDay, setup, signIn } from "./test.utils";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("public listing", () => {
  test("exposes only name and category, without auth", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    await alice.mutation(api.tools.create, drill);

    const tools = await t.query(api.tools.listPublic, {});
    expect(tools).toEqual([{ name: "Cordless drill", category: "power_tools" }]);
  });

  test("signed-out callers cannot browse details", async () => {
    const t = setup();
    await expect(t.query(api.tools.browse, {})).rejects.toThrow(/sign in/i);
  });
});

describe("listings", () => {
  test("users cannot edit or delete someone else's listing", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    const { as: bob } = await signIn(t, "Bob");
    const toolId = await alice.mutation(api.tools.create, drill);

    await expect(bob.mutation(api.tools.update, { toolId, ...drill, name: "Mine now" })).rejects.toThrow(
      /own listings/,
    );
    await expect(bob.mutation(api.tools.remove, { toolId })).rejects.toThrow(/own listings/);
  });

  test("admins can remove any listing, which declines pending requests", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    const { as: bob } = await signIn(t, "Bob");
    const { as: admin } = await signIn(t, "Ada", "admin");
    const toolId = await alice.mutation(api.tools.create, drill);
    const loanId = await bob.mutation(api.loans.request, {
      toolId,
      startDate: isoDay(1),
      endDate: isoDay(3),
    });

    await admin.mutation(api.tools.remove, { toolId });

    expect(await t.query(api.tools.listPublic, {})).toEqual([]);
    const loan = await t.run((ctx) => ctx.db.get(loanId));
    expect(loan?.status).toBe("declined");
  });

  test("validates input on the server", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    await expect(alice.mutation(api.tools.create, { ...drill, name: " " })).rejects.toThrow(/Name must be/);
  });
});

describe("loans", () => {
  test("only the owner can approve, only the borrower can cancel", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    const { as: bob } = await signIn(t, "Bob");
    const { as: carol } = await signIn(t, "Carol");
    const toolId = await alice.mutation(api.tools.create, drill);
    const loanId = await bob.mutation(api.loans.request, {
      toolId,
      startDate: isoDay(1),
      endDate: isoDay(2),
    });

    await expect(bob.mutation(api.loans.decide, { loanId, decision: "approve" })).rejects.toThrow(/owner/);
    await expect(carol.mutation(api.loans.decide, { loanId, decision: "approve" })).rejects.toThrow(/owner/);
    await expect(alice.mutation(api.loans.cancel, { loanId })).rejects.toThrow(/borrower/);

    await alice.mutation(api.loans.decide, { loanId, decision: "approve" });
    const incoming = await alice.query(api.loans.incoming, {});
    expect(incoming[0].status).toBe("approved");
    expect(await carol.query(api.loans.incoming, {})).toEqual([]);
  });

  test("cannot borrow own tool or overlap an approved loan", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    const { as: bob } = await signIn(t, "Bob");
    const { as: carol } = await signIn(t, "Carol");
    const toolId = await alice.mutation(api.tools.create, drill);

    await expect(
      alice.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(2) }),
    ).rejects.toThrow(/own tool/);

    const loanId = await bob.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(5) });
    const carolLoan = await carol.mutation(api.loans.request, {
      toolId,
      startDate: isoDay(4),
      endDate: isoDay(6),
    });
    await alice.mutation(api.loans.decide, { loanId, decision: "approve" });

    expect((await t.run((ctx) => ctx.db.get(carolLoan)))?.status).toBe("declined");
    await expect(
      carol.mutation(api.loans.request, { toolId, startDate: isoDay(3), endDate: isoDay(4) }),
    ).rejects.toThrow(/already booked/);
  });

  test("rejects past and oversized date ranges", async () => {
    const t = setup();
    const { as: alice } = await signIn(t, "Alice");
    const { as: bob } = await signIn(t, "Bob");
    const toolId = await alice.mutation(api.tools.create, drill);
    await expect(
      bob.mutation(api.loans.request, { toolId, startDate: isoDay(-1), endDate: isoDay(1) }),
    ).rejects.toThrow(/past/);
    await expect(
      bob.mutation(api.loans.request, { toolId, startDate: isoDay(1), endDate: isoDay(40) }),
    ).rejects.toThrow(/at most/);
  });

  test("only admins see all loans and can mark trusted lenders", async () => {
    const t = setup();
    const { as: alice, userId: aliceId } = await signIn(t, "Alice");
    const { as: admin } = await signIn(t, "Ada", "admin");

    await expect(alice.query(api.loans.listAllForAdmin, {})).rejects.toThrow(/Admins only/);
    await expect(alice.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true })).rejects.toThrow(
      /Admins only/,
    );

    await admin.mutation(api.users.setTrustedLender, { userId: aliceId, trusted: true });
    expect((await alice.query(api.users.me, {}))?.trustedLender).toBe(true);
  });
});
