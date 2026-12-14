import { parseIntegrationMode, runIntegration } from './integration-runner';

runIntegration({ mode: parseIntegrationMode(process.argv.slice(2)) }).then(code => { process.exitCode = code; }).catch(error => {
  // Runner errors contain a stage and safe diagnostic, never a database driver message.
  console.error(error.message);
  process.exitCode = 1;
});
