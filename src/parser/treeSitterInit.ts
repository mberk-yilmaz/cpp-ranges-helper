import * as path from 'path';
import type Parser from 'web-tree-sitter';

// web-tree-sitter's module.exports IS the Parser class (with an async init method).
// We require it at runtime to avoid webpack trying to statically analyze the WASM import.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const ParserCtor = require('web-tree-sitter') as typeof Parser & {
  init(options?: { locateFile?: (name: string) => string }): Promise<void>;
  Language: { load(path: string): Promise<Parser.Language> };
};

let _parser: Parser | null = null;
let _initPromise: Promise<Parser> | null = null;

/**
 * Returns a lazily-initialized singleton Tree-sitter parser with the C++ grammar.
 * Safe to call concurrently — all callers share the same Promise.
 *
 * WASM files must be in the same directory as the bundled extension.js (dist/).
 * They are placed there by the Webpack CopyWebpackPlugin.
 */
export async function getParser(): Promise<Parser> {
  if (_parser) {return _parser;}
  if (_initPromise) {return _initPromise;}

  _initPromise = _init();
  return _initPromise;
}

async function _init(): Promise<Parser> {
  // __dirname at runtime = dist/ (webpack output directory)
  const distDir = __dirname;

  await ParserCtor.init({
    locateFile: (name: string) => path.join(distDir, name),
  });

  const parser = new ParserCtor();

  const cppWasmPath = path.join(distDir, 'tree-sitter-cpp.wasm');
  const CppLanguage = await ParserCtor.Language.load(cppWasmPath);
  parser.setLanguage(CppLanguage);

  _parser = parser;
  return parser;
}

/**
 * Dispose the singleton parser (call on extension deactivation).
 */
export function disposeParser(): void {
  _parser?.delete();
  _parser = null;
  _initPromise = null;
}
