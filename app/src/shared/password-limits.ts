/**
 * The longest text of each field of a saved password that the vault keeps, in UTF-16 code
 * units. The settings page checks them before it saves an edit, so it can say why one is too
 * long.
 */
export const passwordFieldLimits = {
  origin: 2048,
  username: 1024,
  password: 1024,
  note: 8192,
} as const;
