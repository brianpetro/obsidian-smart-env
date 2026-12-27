import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import obsidian_md from "eslint-plugin-obsidianmd";
import tseslint from "typescript-eslint";

const common_ignores = [
  "**/node_modules/**",
  "**/dist/**",
  "**/*.min.js",
  "**/coverage/**",
  "**/eslint.config.*",
  "**/eslint.base.*",
  "**/esbuild.js",
  "**/release.js",
  "**/*.test.js",
  "**/test/**",
  "**/tests/**",
  "**/releases/**",
  "**/package.json",
  "**/♻️/**",
];

const javascript_rules = {
  files: ["**/*.js", "**/*.mjs", "**/*.cjs"],
  rules: {
    "@typescript-eslint/no-deprecated": "off",
    "obsidianmd/ui/sentence-case": [
      "warn",
      {
        brands: [
          "Smart Environment",
          "Smart Env",
          "Smart Lookup",
          "Smart Loop",
          "Pro plugins",
          "Smart Connections",
          "Smart Context",
          "Smart Chat",
          "Smart Graph"
        ],
        acronyms: ["OK"],
        enforceCamelCaseLower: false,
      },
    ],
  },
};

const language_options = {
  globals: { ...globals.browser },
  parser: tseslint.parser,
  parserOptions: {
    projectService: true,
    jsDocParsingMode: "all",
  },
};

// Preserve the existing profile for consumers that have not opted in.
export default defineConfig([
  { languageOptions: language_options },
  globalIgnores([...common_ignores, "**/main.js", "**/migrations/**"]),
  ...obsidian_md.configs.recommended,
  javascript_rules,
]);

/**
 * Type-aware JavaScript checks for a plugin with its own tsconfig.json.
 * Only the bundle at the repository root is generated. src/main.js and
 * the migrations it imports are production code.
 *
 * @param {string} plugin_root Absolute directory containing the plugin manifest.
 */
export function create_core_eslint_config(plugin_root) {
  // The host's 0.3 release predates Obsidian's promise rule.
  const promise_rule = obsidian_md.rules["no-misused-promises"]
    ? "obsidianmd/no-misused-promises"
    : "@typescript-eslint/no-misused-promises";
  return defineConfig([
    globalIgnores([
      ...common_ignores,
      "main.js",
      "**/test_support/**",
      "**/*.spec.js",
      "**/__tests__/**",
    ]),
    ...obsidian_md.configs.recommended,
    javascript_rules,
    {
      files: ["src/**/*.js", "migrations/**/*.js", "index.js", "smart_env.config.js", "src/**/*.ts"],
      languageOptions: {
        ...language_options,
        parserOptions: {
          ...language_options.parserOptions,
          tsconfigRootDir: plugin_root,
        },
      },
      rules: {
        "@typescript-eslint/no-deprecated": "warn",
        "@typescript-eslint/await-thenable": "error",
        "@typescript-eslint/no-floating-promises": "error",
        [promise_rule]: "error",
        "@typescript-eslint/no-unsafe-argument": "warn",
        "@typescript-eslint/no-unsafe-assignment": "warn",
        "@typescript-eslint/no-unsafe-call": "warn",
        "@typescript-eslint/no-unsafe-member-access": "warn",
        "@typescript-eslint/no-unsafe-return": "warn",
        "obsidianmd/no-unsupported-api": "error",
        "obsidianmd/no-plugin-as-component": "error",
        "obsidianmd/no-view-references-in-plugin": "error",
        "obsidianmd/prefer-file-manager-trash-file": "warn",
        "obsidianmd/prefer-instanceof": "error",
      },
    },
  ]);
}
