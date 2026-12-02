// Lets tsx scripts import src/lib modules that start with `import "server-only"` (that package throws outside Next).
// Usage: tsx --require ./scripts/server-only-stub.cjs scripts/<script>.ts
/* eslint-disable @typescript-eslint/no-require-imports -- a CommonJS preload script */
const Module = require("node:module");
const { join } = require("node:path");

const EMPTY = join(__dirname, "empty-module.cjs");
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === "server-only" ? EMPTY : resolve.call(this, request, ...rest);
};
