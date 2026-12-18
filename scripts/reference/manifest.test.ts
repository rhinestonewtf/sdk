import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { manifest, type Node, type SymbolEntry } from './manifest'

const src = resolve(dirname(fileURLToPath(import.meta.url)), '../../src')

type Container = ts.InterfaceDeclaration | ts.ClassDeclaration

const leaves = (nodes: Node[]): SymbolEntry[] =>
  nodes.flatMap((node) => (node.kind === 'group' ? leaves(node.items) : [node]))

function parse(file: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    readFileSync(file, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  )
}

function moduleFile(from: string, specifier: string): string {
  const base = resolve(dirname(from), specifier)
  const file = [`${base}.ts`, join(base, 'index.ts')].find(existsSync)
  if (!file) throw new Error(`Cannot resolve ${specifier} from ${from}`)
  return file
}

function bindings(statement: ts.Statement): readonly ts.ModuleExportName[] {
  if (ts.isExportDeclaration(statement)) {
    return statement.exportClause && ts.isNamedExports(statement.exportClause)
      ? statement.exportClause.elements.map((element) => element.name)
      : []
  }
  const named = ts.isImportDeclaration(statement)
    ? statement.importClause?.namedBindings
    : undefined
  return named && ts.isNamedImports(named)
    ? named.elements.map((element) => element.name)
    : []
}

function exportsName(file: string, name: string): boolean {
  return parse(file).statements.some(
    (statement) =>
      (ts.isExportDeclaration(statement) &&
        bindings(statement).some((binding) => binding.text === name)) ||
      ((ts.isInterfaceDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
        statement.name?.text === name &&
        !!statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
        )),
  )
}

function declaration(file: string, name: string): Container | undefined {
  const { statements } = parse(file)
  const local = statements.find(
    (statement): statement is Container =>
      (ts.isInterfaceDeclaration(statement) ||
        ts.isClassDeclaration(statement)) &&
      statement.name?.text === name,
  )
  if (local) return local
  for (const statement of statements) {
    if (
      !(ts.isExportDeclaration(statement) || ts.isImportDeclaration(statement))
    ) {
      continue
    }
    const specifier = statement.moduleSpecifier
    if (!specifier || !ts.isStringLiteral(specifier)) continue
    const binding = bindings(statement).find(({ text }) => text === name)
    const element = binding?.parent
    if (
      element &&
      (ts.isExportSpecifier(element) || ts.isImportSpecifier(element))
    ) {
      return declaration(
        moduleFile(file, specifier.text),
        (element.propertyName ?? element.name).text,
      )
    }
  }
  return undefined
}

describe('reference manifest', () => {
  const methods = leaves(manifest).filter((entry) => entry.container)

  it.each(
    methods.map((entry) => [`${entry.container}#${entry.symbol}`, entry]),
  )('documents %s on the container its source module exports', (_, entry) => {
    const { container, source, symbol } = entry as SymbolEntry & {
      container: string
    }
    const module = moduleFile(join(src, 'index.ts'), source)
    expect(exportsName(module, container)).toBe(true)
    const owner = declaration(module, container)
    const member = owner?.members.find(
      (candidate) =>
        candidate.name !== undefined &&
        ts.isIdentifier(candidate.name) &&
        candidate.name.text === symbol,
    )
    expect(member).toBeDefined()
    const docs = member ? ts.getJSDocCommentsAndTags(member) : []
    expect(docs.some((doc) => ts.isJSDoc(doc) && !!doc.comment)).toBe(true)
  })
})
