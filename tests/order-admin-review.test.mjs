import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import ts from "typescript";

const source = readFileSync(new URL("../src/components/orders-admin.tsx", import.meta.url), "utf8");
const ast = ts.createSourceFile("orders-admin.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const names = new Set(["approveOrder", "forceApproveOrder", "closeTakeOrder"]);
const functions = [];
function visit(node) {
  if (ts.isFunctionDeclaration(node) && names.has(node.name?.text)) {
    functions.push(node.getText(ast));
  }
  ts.forEachChild(node, visit);
}
visit(ast);
assert.equal(functions.length, names.size);
const reviewCode = ts.transpileModule(functions.join("\n"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022 },
}).outputText;

function setup(rpc = async () => {}) {
  const calls = [];
  const ctx = createContext({
    busy: false, loading: false, exporting: false,
    reviewingRef: { current: false }, reload: 0,
    takeOrder: null, takeError: "",
    ordersRpc: async (...args) => { calls.push(args); return rpc(...args); },
    orderError: (e) => e.message,
  });
  for (const name of ["busy", "loading", "error", "message", "takeOrder", "takeError", "reviewingOrderId", "reload"]) {
    ctx["set" + name[0].toUpperCase() + name.slice(1)] = value => {
      ctx[name] = typeof value === "function" ? value(ctx[name]) : value;
    };
  }
  runInContext(reviewCode, ctx);
  return { ctx, calls };
}
const draft = { id: "order-1", revision: 3, status: "draft", items: [{ quantity: "2.5" }] };

test("take order opens app confirmation without reviewing the live order", () => {
  const { ctx, calls } = setup();
  ctx.forceApproveOrder(draft);
  assert.equal(ctx.takeOrder, draft);
  assert.equal(calls.length, 0);
  ctx.closeTakeOrder();
  assert.equal(ctx.takeOrder, null);
  assert.equal(calls.length, 0);
});

test("confirmation reviews returned draft with its revision and refreshes", async () => {
  const { ctx, calls } = setup();
  ctx.forceApproveOrder(draft);
  await ctx.approveOrder(draft, true);
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [["bm_orders_review", {
    p_order: "order-1", p_revision: 3, p_action: "approved", p_comment: "",
  }]]);
  assert.equal(ctx.takeOrder, null);
  assert.equal(ctx.reload, 1);
  assert.equal(ctx.reviewingRef.current, false);
});

test("double confirmation cannot send duplicate review requests", async () => {
  let finish;
  const { ctx, calls } = setup(() => new Promise(resolve => { finish = resolve; }));
  const pending = ctx.approveOrder(draft, true);
  await ctx.approveOrder(draft, true);
  assert.equal(calls.length, 1);
  finish();
  await pending;
});

test("server error stays visible in confirmation and closing refreshes", async () => {
  const { ctx } = setup(async () => { throw Error("revision conflict"); });
  ctx.forceApproveOrder(draft);
  await ctx.approveOrder(draft, true);
  assert.match(ctx.takeError, /revision conflict/);
  assert.equal(ctx.takeOrder, draft);
  assert.equal(ctx.reload, 0);
  ctx.closeTakeOrder();
  assert.equal(ctx.reload, 1);
});

test("empty drafts and already approved orders cannot be forcibly accepted", async () => {
  const { ctx, calls } = setup();
  await ctx.approveOrder({ ...draft, items: [] }, true);
  assert.match(ctx.takeError, /пустой заказ/);
  await ctx.approveOrder({ ...draft, status: "approved" }, true);
  assert.equal(calls.length, 0);
});

test("submitted orders retain ordinary review path", async () => {
  const { ctx, calls } = setup();
  await ctx.approveOrder(draft);
  assert.equal(calls.length, 0);
  await ctx.approveOrder({ ...draft, status: "submitted" });
  assert.equal(calls.length, 1);
});

test("restaurant management precedes consolidated order on both layouts", () => {
  assert.equal([...source.matchAll(/\{renderRestaurantManagement\(\)\}\s*<Text style=\{os.title\}>Сводный заказ<\/Text>/g)].length, 2);
  assert.equal([...source.matchAll(/<OrderCycleManager\b/g)].length, 1);
});
