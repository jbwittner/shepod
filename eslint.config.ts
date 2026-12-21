import { builtinModules } from "node:module";

import javascript from "@eslint/js";
import type { Linter } from "eslint";
import { defineConfig } from "eslint/config";
import prettier from "eslint-config-prettier";
import simpleImportSort from "eslint-plugin-simple-import-sort";
import svelte from "eslint-plugin-svelte";
import globals from "globals";
import typescript from "typescript-eslint";

/** Prefix that Node's own modules are imported with. */
const NODE_PROTOCOL = "node:";

/** Files that no module's tsconfig includes: they are typechecked against the root's base options. */
const FILES_OUTSIDE_MODULES = [
  "eslint.config.ts",
  "scripts/*.ts",
  "packages/{agent,common,core}/vitest.config.ts",
];

/** Node's modules imported without "node:", forbidden so that a package never shadows one of them. */
const BARE_NODE_MODULES: Linter.RuleEntry = [
  "error",
  {
    paths: builtinModules
      .filter((name) => !name.startsWith(NODE_PROTOCOL))
      .map((name) => ({ name, message: `Import "${NODE_PROTOCOL}${name}" instead.` })),
    patterns: [
      {
        // A relative or #lib/ import names its file with its extension, .ts and not .js, as Node
        // needs; SvelteKit's generated ./$types is the exception.
        regex: "^(\\.{1,2}/|#lib/)((?!(.*/)?\\$types$)(.*/)?[^/.]+|.*\\.js)$",
        message: "Write the file's extension: .ts, not .js nor nothing.",
      },
    ],
  },
];

/**
 * The repository's lint rules, written once for every module: typescript-eslint's strict rules,
 * which read the types, plus the coding rules of AGENTS.md that a linter can check.
 */
export default defineConfig(
  {
    ignores: ["**/dist/", "**/build/", "**/.svelte-kit/", "**/coverage/"],
  },
  javascript.configs.recommended,
  typescript.configs.strictTypeChecked,
  svelte.configs.recommended,
  {
    linterOptions: { reportUnusedDisableDirectives: "error" },
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        projectService: {
          allowDefaultProject: FILES_OUTSIDE_MODULES,
          defaultProject: "tsconfig.base.json",
        },
        tsconfigRootDir: import.meta.dirname,
        extraFileExtensions: [".svelte"],
      },
    },
    plugins: { "simple-import-sort": simpleImportSort },
    rules: {
      // No nested ternary, no ??= (AGENTS.md, rules 3 and 5).
      "no-nested-ternary": "error",
      "logical-assignment-operators": ["error", "never"],
      "no-param-reassign": "error",
      "prefer-const": "error",
      "no-restricted-imports": BARE_NODE_MODULES,
      // A let without a value declares its type, so that its type never evolves.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            ":matches(Program, BlockStatement, SwitchCase, StaticBlock) > VariableDeclaration[kind='let'] > VariableDeclarator[init=null]:not([id.typeAnnotation])",
          message: "Declare the type of a let that has no value.",
        },
      ],
      "simple-import-sort/imports": "error",
      "simple-import-sort/exports": "error",
      // Explicit return types; inline callbacks typed by their context need none.
      "@typescript-eslint/explicit-function-return-type": [
        "error",
        { allowExpressions: true, allowTypedFunctionExpressions: true },
      ],
      "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
      "@typescript-eslint/consistent-type-exports": "error",
      // A Nest module is a class with only static methods, made meaningful by its decorator.
      "@typescript-eslint/no-extraneous-class": ["error", { allowWithDecorator: true }],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      // Nest types its options as classes it never checks with instanceof, and tests fake classes.
      "@typescript-eslint/no-unsafe-class-instance-assignment": "off",
      // Numbers and booleans read well in a template; objects and undefined do not.
      "@typescript-eslint/restrict-template-expressions": [
        "error",
        { allowNumber: true, allowBoolean: true },
      ],
    },
  },
  {
    files: ["**/*.svelte"],
    languageOptions: {
      parserOptions: { parser: typescript.parser },
    },
    // svelte/prefer-const knows that the runes' results, such as $props(), are written with let.
    rules: { "prefer-const": "off", "svelte/prefer-const": "error" },
  },
  {
    // Vitest's mocks are read as methods (expect(fake.close)): they use no this.
    files: ["packages/*/test/**"],
    rules: { "@typescript-eslint/unbound-method": "off" },
  },
  {
    // The secrets are removed from the environment by name, so that no child process inherits them.
    files: ["packages/*/src/main.ts"],
    rules: { "@typescript-eslint/no-dynamic-delete": "off" },
  },
  {
    files: ["packages/front/src/**"],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    // Nest injects a class from the metadata of its import: an import type would erase it.
    files: ["packages/core/src/**", "packages/agent/src/**"],
    rules: { "@typescript-eslint/consistent-type-imports": "off" },
  },
  prettier,
  svelte.configs.prettier,
  {
    // Always braces (AGENTS.md, rule 3); eslint-config-prettier turns curly off, "all" agrees with it.
    rules: { curly: ["error", "all"] },
  },
);
