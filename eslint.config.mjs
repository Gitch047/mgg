import nextCoreWebVitals from "eslint-config-next/core-web-vitals";
import nextTypescript from "eslint-config-next/typescript";

// House cleaning (Nov 2026): the correctness rules are back ON. The old
// config disabled nearly everything to get past early lint noise; a codebase
// that promises to be pristine should not silence the rules that catch dead
// variables, unreachable code and accidental fall-throughs. Only the rules
// that are genuinely wrong for this tree stay off, each with its reason:
//   - no-undef: TypeScript owns undefined-name detection.
//   - no-explicit-any / no-non-null-assertion: deliberate, documented style.
//   - react-hooks/purity, react-compiler: Next 16 compiler rules, a future
//     adoption round, not a hygiene round.
//   - no-console stays off globally because scripts/*.mjs tooling logs on
//     purpose — the src/-scoped override below enforces it where it matters.
const eslintConfig = [...nextCoreWebVitals, ...nextTypescript, {
  rules: {
    // TypeScript rules
    "@typescript-eslint/no-explicit-any": "off",
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
    "@typescript-eslint/no-non-null-assertion": "off",
    "@typescript-eslint/ban-ts-comment": "off",
    "@typescript-eslint/prefer-as-const": "off",
    "@typescript-eslint/no-unused-disable-directive": "off",

    // React rules
    "react-hooks/exhaustive-deps": "warn",
    "react-hooks/purity": "off",
    "react/no-unescaped-entities": "off",
    "react/display-name": "off",
    "react/prop-types": "off",
    "react-compiler/react-compiler": "off",

    // Next.js rules
    "@next/next/no-img-element": "off",
    "@next/next/no-html-link-for-pages": "off",

    // General JavaScript rules
    "prefer-const": "error",
    "no-unused-vars": "off", // core rule: superseded by the TS rule above
    "no-console": "off",
    "no-debugger": "error",
    "no-empty": ["error", { allowEmptyCatch: true }],
    "no-irregular-whitespace": "error",
    "no-case-declarations": "error",
    "no-fallthrough": "error",
    "no-mixed-spaces-and-tabs": "error",
    "no-redeclare": "error",
    "no-undef": "off",
    "no-unreachable": "error",
    "no-useless-escape": "error",
  },
}, {
  // src/ is the app itself: any console.* there is a leftover, not logging.
  files: ["src/**/*.ts", "src/**/*.tsx"],
  rules: {
    "no-console": "error",
  },
}, {
  // The PDF.js worker, standard fonts, cmaps and wasm are copied verbatim from
  // the pinned pdfjs-dist package by predev/prebuild. Linting minified
  // third-party output produces thousands of meaningless warnings and all of
  // it is gitignored anyway.
  ignores: ["node_modules/**", ".next/**", "out/**", "build/**", "next-env.d.ts", "examples/**", "skills", "download/**", "scripts/__pycache__/**", "public/pdf.worker.min.mjs", "public/standard_fonts/**", "public/cmaps/**", "public/wasm/**"]
}];

export default eslintConfig;
