import shared_eslint_config from "./eslint.base.mjs";

export default [
  ...shared_eslint_config,
  {
    files: ["scripts/core-analyzer/*.mjs"],
    languageOptions: {
      parserOptions: {
        tsconfigRootDir: import.meta.dirname,
        projectService: { allowDefaultProject: ["scripts/core-analyzer/*.mjs"] },
      },
    },
  },
];
