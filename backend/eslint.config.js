import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'src/generated', 'eslint.config.js'] },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  prettier,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['scripts/*.mjs'] },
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
            'NewExpression[callee.name=/^(AuthRepository|ConversationRepository|VectorRepository|UserRepository|AuthService|TokenService|RedisCacheService|ChatService|OpenAiChatService|PromptService|ConversationService|OpenAiEmbeddingService|RetrievalService|UserService|EtlService|LiveMovieSyncService|CsvDocumentSource|JsonDocumentSource|MarkdownDocumentSource|TmdbDocumentSource|TmdbService|TmdbGateway)$/]',
          message: 'Application-owned classes must only be used statically.',
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        URL: 'readonly',
      },
    },
    rules: {
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/prefer-promise-reject-errors': 'off',
    },
  },
  {
    files: ['tests/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'NewExpression[callee.name=/^(AuthRepository|ConversationRepository|VectorRepository|UserRepository|AuthService|TokenService|RedisCacheService|ChatService|OpenAiChatService|PromptService|ConversationService|OpenAiEmbeddingService|RetrievalService|UserService|EtlService|LiveMovieSyncService|CsvDocumentSource|JsonDocumentSource|MarkdownDocumentSource|TmdbDocumentSource|TmdbService|TmdbGateway)$/]',
          message: 'Application-owned classes must only be used statically.',
        },
      ],
    },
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
