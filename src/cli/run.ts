/** The command was typed wrong. Its message is the usage text. */
export class UsageError extends Error {
  override readonly name = 'UsageError';
}

/** Runs a command and turns whatever it throws into one readable line and a failing exit code. */
export async function run(command: () => Promise<void>): Promise<void> {
  // With `| head` the reader leaves early. The command still has to finish what it is doing.
  process.stdout.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
  });
  try {
    await command();
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message);
      process.exitCode = 2;
      return;
    }
    // Node hides the useful part of a network failure in `cause`.
    const cause = error instanceof Error && error.cause instanceof Error && error.cause.message !== error.message ? ` (${error.cause.message})` : '';
    console.error(`${error instanceof Error && error.name === 'BlockedError' ? 'BLOCKED' : 'Error'}: ${error instanceof Error ? error.message : error}${cause}`);
    process.exitCode = 1;
  }
}
