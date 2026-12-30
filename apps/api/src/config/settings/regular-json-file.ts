import { lstatSync, readFileSync } from 'node:fs';

/**
 * Reads and parses a JSON config file strictly as a regular non-symlink file,
 * stripping any leading UTF-8 BOM.
 */
export function readRegularJsonFileStrict(filePath: string): unknown {
  const st = lstatSync(filePath);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new Error(
      `Refusing symlinked or non-regular config file at "${filePath}"`,
    );
  }
  return JSON.parse(readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}
