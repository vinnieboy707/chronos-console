// PURPOSE: Index module or file in chronos-console.
"use strict";
// Local strict-preset rules for the no-silent-failure policy: empty catches, swallowed
// rejections, and unawaited promise chains are errors, never warnings.
function blockText(source, node) {
  return source.getText(node).slice(1, -1).trim();
}
function literalSwallow(node) {
  if (!node) return false;
  if (node.type === "Identifier" && node.name === "undefined") return true;
  if (node.type === "Literal" && (node.value === null || node.value === false || node.value === undefined)) return true;
  if (node.type === "UnaryExpression" && node.operator === "void") return true;
  return false;
}
module.exports = {
  rules: {
    "no-empty-catch": {
      meta: {
        type: "problem",
        docs: { description: "disallow an empty catch block with no stated reason" },
        schema: [],
        messages: { empty: "empty catch swallows the failure; handle it, rethrow it, or state why in a comment" }
      },
      create(context) {
        const source = context.getSourceCode();
        return {
          CatchClause(node) {
            if (blockText(source, node.body) === "") context.report({ node: node.body, messageId: "empty" });
          }
        };
      }
    },
    "no-swallowed-promise": {
      meta: {
        type: "problem",
        docs: { description: "disallow a .catch handler that discards the rejection" },
        schema: [],
        messages: { swallowed: "this .catch swallows the rejection; handle it, log it, rethrow it, or state why in a comment" }
      },
      create(context) {
        const source = context.getSourceCode();
        return {
          CallExpression(node) {
            if (!node.callee || node.callee.type !== "MemberExpression" || node.callee.computed) return;
            if (!node.callee.property || node.callee.property.type !== "Identifier" || node.callee.property.name !== "catch") return;
            const handler = node.arguments[0];
            if (!handler || (handler.type !== "ArrowFunctionExpression" && handler.type !== "FunctionExpression")) return;
            let swallowed = false;
            const isBlock = handler.body.type === "BlockStatement";
            if (isBlock && handler.body.body.length === 0) swallowed = blockText(source, handler.body) === "";
            else if (isBlock && handler.body.body.length === 1 && handler.body.body[0].type === "ReturnStatement") swallowed = literalSwallow(handler.body.body[0].argument);
            else if (!isBlock) swallowed = literalSwallow(handler.body);
            if (swallowed) {
              // An awaited, returned or assigned fallback is a handled degradation; a bare one is swallowed.
              let parent = node.parent;
              let consumed = false;
              while (parent) {
                if (["AwaitExpression", "ReturnStatement", "VariableDeclarator", "AssignmentExpression", "Property", "ArrayExpression", "CallExpression"].includes(parent.type)) {
                  if (parent.type === "ExpressionStatement") break;
                  consumed = true;
                }
                if (parent.type === "ExpressionStatement" || parent.type === "Program") break;
                parent = parent.parent;
              }
              if (!consumed) context.report({ node: handler, messageId: "swallowed" });
            }
          }
        };
      }
    },
    "no-floating-promise": {
      meta: {
        type: "problem",
        docs: { description: "disallow unawaited promise chains and async IIFEs as bare statements" },
        schema: [],
        messages: { floating: "this promise is not awaited or returned; await it, return it, or handle its rejection" }
      },
      create(context) {
        return {
          ExpressionStatement(node) {
            const expr = node.expression;
            if (expr.type !== "CallExpression" || !expr.callee) return;
            if (expr.callee.type === "MemberExpression" && !expr.callee.computed && expr.callee.property && expr.callee.property.type === "Identifier") {
              const name = expr.callee.property.name;
              let wired = false;
              let inner = expr;
              while (inner && inner.type === "CallExpression" && inner.callee && inner.callee.type === "MemberExpression" && !inner.callee.computed && inner.callee.property && inner.callee.property.type === "Identifier") {
                const prop = inner.callee.property.name;
                if (prop === "catch") wired = true;
                if (prop === "then" && inner.arguments.length >= 2) wired = true;
                inner = inner.callee.object;
              }
              if (wired) return;
              if (name === "then" || name === "finally") { context.report({ node, messageId: "floating" }); return; }
              if (expr.callee.object && expr.callee.object.type === "Identifier" && expr.callee.object.name === "Promise" && ["resolve", "reject", "all", "allSettled", "race", "any"].includes(name)) {
                context.report({ node, messageId: "floating" });
              }
              return;
            }
            if (expr.callee.type === "ArrowFunctionExpression" || expr.callee.type === "FunctionExpression") {
              if (expr.callee.async) context.report({ node, messageId: "floating" });
            }
          }
        };
      }
    }
  }
};
