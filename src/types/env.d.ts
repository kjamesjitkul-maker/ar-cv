interface ImportMetaEnv {
  /** Commit SHA of the deployed build, set by the GitHub Actions workflow. */
  readonly VITE_BUILD_SHA?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
