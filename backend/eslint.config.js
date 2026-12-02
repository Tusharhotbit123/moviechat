import js from '@eslint/js';
import stylistic from '@stylistic/eslint-plugin';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'public', 'api', 'eslint.config.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  // Formatting (replaces Prettier, which strips the blank lines below).
  stylistic.configs.customize({
    indent: 2,
    quotes: 'single',
    semi: true,
    commaDangle: 'always-multiline',
    braceStyle: '1tbs',
    arrowParens: true,
  }),
  {
    rules: {
      // Room to breathe: a blank line at the top and bottom of every class and block body.
      '@stylistic/padded-blocks': ['error', { blocks: 'always', classes: 'always', switches: 'never' }],
      '@stylistic/max-len': ['error', { code: 120, ignoreStrings: true, ignoreTemplateLiterals: true, ignoreRegExpLiterals: true, ignoreComments: true }],
    },
  },
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { arguments: false } },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      'lines-between-class-members': ['error', 'always', { exceptAfterSingleLine: true }],
      'padding-line-between-statements': [
        'error',
        { blankLine: 'always', prev: 'import', next: '*' },
        { blankLine: 'never', prev: 'import', next: 'import' },
        { blankLine: 'always', prev: 'block-like', next: 'block-like' },
        { blankLine: 'always', prev: '*', next: 'return' },
      ],
      '@typescript-eslint/no-base-to-string': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      '@typescript-eslint/require-await': 'off',
    },
  },
  {
    files: [
      'src/controllers/**/*.ts',
      'src/gateways/**/*.ts',
      'src/repositories/**/*.ts',
      'src/services/**/*.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'MethodDefinition[static=false]:not([kind="constructor"])',
          message: 'Application class methods must be declared static.',
        },
        {
          selector: 'MethodDefinition[kind="constructor"]',
          message: 'Application classes must not declare constructors.',
        },
        {
          selector: 'ThisExpression',
          message: 'Application classes must not use instance state.',
        },
        {
          selector:
            'NewExpression[callee.name=/^(AuthRepository|ConversationRepository|MovieChunkRepository|AuthService|TokenService|ChatService|OpenAiChatService|PromptService|ConversationService|OpenAiEmbeddingService|ChatRetrievalService|EtlService|WikipediaService|LiveMovieSyncService|CsvDocumentSource|JsonDocumentSource|MarkdownDocumentSource|TmdbDocumentSource|TmdbGateway)$/]',
          message: 'Application-owned classes must only be used statically.',
        },
      ],
    },
  },
  {
    // node:test's describe/it return promises the runner awaits itself.
    files: ['**/*.test.ts'],
    rules: { '@typescript-eslint/no-floating-promises': 'off' },
  },
  {
    files: ['src/routes/**/*.routes.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'zod',
              message: 'Request validation schemas belong in src/dto.',
            },
          ],
          patterns: [
            {
              group: [
                '@/services/**',
                '@/repositories/**',
                '@/gateways/**',
                '@/config/**',
              ],
              message: 'Routes must call controllers instead of data or business layers.',
            },
          ],
        },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ArrowFunctionExpression[async=true]',
          message: 'Async request handling belongs in controllers, not routes.',
        },
      ],
    },
  },
  {
    files: ['src/controllers/**/*.controller.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'zod',
              message: 'Request validation schemas belong in src/dto.',
            },
          ],
        },
      ],
    },
  },
);
