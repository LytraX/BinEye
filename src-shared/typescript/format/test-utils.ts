/**
 * Test-only helpers for the format golden tests. Not imported by the app.
 */
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const FIXTURES_DIR = path.join(__dirname, '__fixtures__');

/** A fixture's text, by path relative to `__fixtures__/` */
export function readFixture(name: string): string {
  return fs.readFileSync(path.join(FIXTURES_DIR, name), 'utf8');
}

export function readFixtureJson<T = unknown>(name: string): T {
  return JSON.parse(readFixture(name)) as T;
}

/** Fixture file names in a `__fixtures__/` subfolder */
export function listFixtures(folder: string): string[] {
  return fs.readdirSync(path.join(FIXTURES_DIR, folder)).filter(f => !f.endsWith('.md'));
}

const EXTENSION_SOURCE = path.resolve(__dirname, '../../../src-vscode/src/extension.ts');

function literalValue(node: ts.Expression, sheetId: string): unknown {
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(
      node.properties.map(p => {
        if (
          !ts.isPropertyAssignment(p) ||
          !(ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
        ) {
          throw new Error(`Unsupported property in the template: ${p.getText()}`);
        }
        return [p.name.text, literalValue(p.initializer, sheetId)];
      })
    );
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.map(e => literalValue(e, sheetId));
  }
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isNumericLiteral(node)) {
    return Number(node.text);
  }
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  // The template's only call is nanoid() for the sheet id
  if (ts.isCallExpression(node) && node.expression.getText() === 'nanoid') {
    return sheetId;
  }
  throw new Error(`Unsupported expression in the template: ${node.getText()}`);
}

/**
 * The document the VS Code extension's "new document" command writes (`emptySession` in
 * src-vscode/src/extension.ts), read from the source with nanoid() replaced by `sheetId`.
 */
export function extractExtensionTemplate(sheetId: string): unknown {
  const source = ts.createSourceFile(
    EXTENSION_SOURCE,
    fs.readFileSync(EXTENSION_SOURCE, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  );
  let value: unknown;
  const visit = (node: ts.Node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'emptySession' &&
      node.initializer
    ) {
      value = literalValue(node.initializer, sheetId);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  if (value === undefined) {
    throw new Error('emptySession not found in src-vscode/src/extension.ts');
  }
  return value;
}
