/**
 * Netlify builds must run on Linux. On Windows the Next.js runtime writes paths such as
 * '\var\task\apps\web' into the server function; JavaScript reads "\v" and "\t" as control
 * characters, so every page then fails with ERR_MODULE_NOT_FOUND.
 */
if (process.platform === 'win32') {
  console.error(
    'Refusing to build the storefront for Netlify on Windows: the deployed site would crash.\n' +
      'Deploy with the "Deploy production" GitHub workflow, or from a Linux container ' +
      '(docs/deployment.md, section 2.3).',
  );
  process.exit(1);
}
