/**
 * The oracle interface major the bundled PXE runs: it refuses a contract compiled for another major
 * on its first execution, so a contract file for another major is never worth downloading.
 * `held-artifacts.test.ts` pins it to the installed `@aztec-labs/pxe`.
 */
export const PXE_ORACLE_MAJOR = 33
