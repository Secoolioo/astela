/** Who the report is made for, so that it names neither the account nor the home folder. */
export interface Identity {
  /** The home folder of the account, such as `/home/ada` or `C:\Users\Ada`. */
  readonly home?: string;
  /** The name of the account. */
  readonly user?: string;
}

const escape = (text: string): string => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);

/**
 * Takes the account out of a text: the home folder becomes `~`, and the account name as a
 * folder of a path, such as the folder of the managed preferences of a user on macOS, becomes
 * `<user>`. Both match with either kind of slash, and the home folder also in another case on
 * a system whose paths ignore case.
 * @param text - The text, such as a report.
 * @param identity - The account.
 */
export function redactAccount(text: string, identity: Identity): string {
  let result = text;
  const home = identity.home?.replace(/[\\/]+$/, '') ?? '';
  // A home folder of the root of the file system, or of nothing, names nobody.
  if (home.length > 1) {
    const pattern = home
      .split(/[\\/]+/)
      .map(escape)
      .join(String.raw`[\\/]`);
    result = result.replaceAll(new RegExp(`${pattern}(?=[\\\\/\\s]|$)`, 'gi'), '~');
  }
  const user = identity.user ?? '';
  if (user !== '') {
    result = result.replaceAll(
      new RegExp(String.raw`(?<=[\\/])${escape(user)}(?=[\\/\s]|$)`, 'gi'),
      '<user>',
    );
  }
  return result;
}

/**
 * Takes web addresses out of a text, such as the message of a failed check of updates that
 * names the server of an organization.
 * @param text - The text.
 */
export function redactAddresses(text: string): string {
  return text.replaceAll(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<address>');
}
