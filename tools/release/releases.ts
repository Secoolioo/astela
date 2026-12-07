/**
 * Reads the published releases of the repository from the GitHub REST API. The release and
 * Pages workflows use it to decide what to build and what the website, the update feed and
 * the package repositories list.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** A downloadable file of a release. */
export interface ReleaseAsset {
  readonly name: string;
  readonly size: number;
  /** Public download URL. */
  readonly url: string;
}

/** A published (not draft) release. */
export interface PublishedRelease {
  readonly version: string;
  readonly channel: 'stable' | 'beta';
  readonly publishedAt: string;
  /** Web page of the release. */
  readonly page: string;
  readonly assets: readonly ReleaseAsset[];
}

interface ApiRelease {
  readonly tag_name: string;
  readonly draft: boolean;
  readonly published_at: string | null;
  readonly html_url: string;
  readonly assets: readonly { name: string; size: number; browser_download_url: string }[];
}

/** Product identifiers from brand.json. */
export function readBrand(): {
  slug: string;
  productName: string;
  repository: string;
  website: string;
} {
  return JSON.parse(readFileSync(resolve(import.meta.dirname, '../../brand.json'), 'utf8')) as {
    slug: string;
    productName: string;
    repository: string;
    website: string;
  };
}

/** The channel of a version: prereleases go to beta. */
export function channelOf(version: string): 'stable' | 'beta' {
  return version.includes('-') ? 'beta' : 'stable';
}

/** Splits a version into its numeric core and its prerelease identifiers. */
function splitVersion(version: string): [number[], string[]] {
  const [core = '', pre] = version.split(/-(.*)/s);
  return [core.split('.').map(Number), pre === undefined ? [] : pre.split('.')];
}

/**
 * Compares two versions of the form `X.Y.Z` or `X.Y.Z-label.N` by SemVer precedence.
 * @returns A negative number, zero or a positive number.
 */
export function compareVersions(a: string, b: string): number {
  const [coreA, preA] = splitVersion(a);
  const [coreB, preB] = splitVersion(b);
  for (let i = 0; i < 3; i += 1) {
    const diff = (coreA[i] ?? 0) - (coreB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (preA.length === 0 || preB.length === 0) return preB.length - preA.length;
  for (let i = 0; i < Math.max(preA.length, preB.length); i += 1) {
    const x = preA[i];
    const y = preB[i];
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1;
    const numeric = /^\d+$/.test(x) && /^\d+$/.test(y);
    const diff = numeric ? Number(x) - Number(y) : x.localeCompare(y);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * The release from which the live update proof updates to a new version: the newest earlier
 * release of the same channel, whose installations receive the new version from the live
 * feed and repositories. Installations of a beta follow the beta channel, which also receives
 * stable releases, so a stable release without an earlier stable one is reached from the
 * newest earlier beta.
 * @param releases - The published releases, in any order.
 * @param version - The new version.
 * @returns The earlier version, or `undefined` when no installation updates to the new one
 *   with its normal configuration, as for the first release.
 */
export function previousRelease(
  releases: readonly Pick<PublishedRelease, 'version' | 'channel'>[],
  version: string,
): string | undefined {
  const channel = channelOf(version);
  const earlier = releases
    .filter((r) => compareVersions(r.version, version) < 0)
    .toSorted((a, b) => compareVersions(a.version, b.version));
  const sameChannel = earlier.findLast((r) => r.channel === channel);
  return (sameChannel ?? (channel === 'stable' ? earlier.at(-1) : undefined))?.version;
}

/** How many days after its publication a run catches up the live update proof of a release. */
export const liveUpdateCatchUpDays = 14;

/**
 * The name of the artifact that the release workflow keeps when the live update proof of a
 * version passes.
 * @param version - The version that the proof updates to.
 */
export function liveUpdateProofName(version: string): string {
  return `live-update-v${version}`;
}

/** An artifact as the list of artifacts of the REST API describes it. */
export interface ApiArtifact {
  readonly expired: boolean;
  readonly workflow_run?: {
    readonly head_branch?: string | null;
    readonly head_repository_id?: number | null;
    readonly repository_id?: number | null;
  } | null;
}

/**
 * Tells whether an artifact records a passed live update proof: it has not expired and a run
 * on `main` of the repository itself kept it, not the run of a pull request or of a fork.
 * @param artifact - An artifact named after the proof.
 */
export function isLiveUpdateProof(artifact: ApiArtifact): boolean {
  const run = artifact.workflow_run;
  return (
    !artifact.expired &&
    run?.head_branch === 'main' &&
    typeof run.repository_id === 'number' &&
    run.head_repository_id === run.repository_id
  );
}

/**
 * Decides whether a run of the release workflow catches up the live update proof of the
 * version on `main`: the run does not release it, because a run before it published the
 * version, the version came out at most {@link liveUpdateCatchUpDays} days ago, it has a
 * previous release, and no proof of it has passed. A proof that the release run skipped or
 * that failed is therefore run again (ADR 0056).
 * @param options - What the plan knows about the version.
 * @param options.release - Whether this run releases the version.
 * @param options.publishedAt - When the version was published, or `undefined` when it is not.
 * @param options.previous - The release that the proof updates from, if any.
 * @param options.now - The current time.
 * @param options.artifacts - The artifacts named after the proof of the version.
 */
export function catchesUpLiveUpdate(options: {
  readonly release: boolean;
  readonly publishedAt: string | undefined;
  readonly previous: string | undefined;
  readonly now: Date;
  readonly artifacts: readonly ApiArtifact[];
}): boolean {
  return (
    !options.release &&
    mayCatchUpLiveUpdate(options.publishedAt, options.previous, options.now) &&
    !options.artifacts.some(isLiveUpdateProof)
  );
}

/**
 * Tells whether the version on `main` may need a catch-up of its live update proof, before
 * the plan lists the artifacts: it is published, came out at most
 * {@link liveUpdateCatchUpDays} days ago and has a previous release.
 * @param publishedAt - When the version was published, or `undefined` when it is not.
 * @param previous - The release that the proof updates from, or `undefined` when none exists.
 * @param now - The current time.
 */
export function mayCatchUpLiveUpdate(
  publishedAt: string | undefined,
  previous: string | undefined,
  now: Date,
): boolean {
  if (publishedAt === undefined || previous === undefined) return false;
  const age = now.getTime() - Date.parse(publishedAt);
  return age >= 0 && age <= liveUpdateCatchUpDays * 24 * 60 * 60 * 1000;
}

/**
 * Reads a `SHA256SUMS` file as `sha256sum` writes it, in text or binary mode.
 * @param text - The file content.
 * @returns The hexadecimal SHA-256 of each listed file, by file name.
 */
export function parseChecksums(text: string): Map<string, string> {
  return new Map(
    text
      .split('\n')
      .map((line) => /^([0-9a-f]{64}) [ *](.+)$/.exec(line.trim()))
      .filter((match) => match !== null)
      .map((match) => [match[2] ?? '', match[1] ?? '']),
  );
}

/**
 * Checks a downloaded file against the checksums of its release.
 * @param checksums - The checksums from {@link parseChecksums}.
 * @param name - The asset name.
 * @param bytes - The downloaded file.
 * @throws {Error} When the checksums do not list the file or its SHA-256 differs.
 */
export function verifyChecksum(
  checksums: ReadonlyMap<string, string>,
  name: string,
  bytes: Uint8Array,
): void {
  const expected = checksums.get(name);
  if (expected === undefined) throw new Error(`SHA256SUMS does not list ${name}`);
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== expected) {
    throw new Error(`${name} has the SHA-256 ${actual}, but SHA256SUMS names ${expected}`);
  }
}

/**
 * Calls the GitHub REST API with the workflow token when one is set.
 * @param path - API path, such as `/repos/o/r/releases`.
 */
export async function github(path: string): Promise<Response> {
  const token = process.env['GH_TOKEN'] ?? process.env['GITHUB_TOKEN'];
  return fetch(`https://api.github.com${path}`, {
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      ...(token === undefined || token === '' ? {} : { authorization: `Bearer ${token}` }),
    },
  });
}

/**
 * Lists the published releases with a `v` tag, oldest version first.
 * @param repository - `owner/name`.
 */
export async function listPublishedReleases(repository: string): Promise<PublishedRelease[]> {
  const releases: PublishedRelease[] = [];
  for (let page = 1; ; page += 1) {
    const response = await github(`/repos/${repository}/releases?per_page=100&page=${page}`);
    if (!response.ok) throw new Error(`Listing releases failed: ${response.status}`);
    const batch = (await response.json()) as ApiRelease[];
    for (const release of batch) {
      if (release.draft || release.published_at === null || !/^v\d/.test(release.tag_name)) {
        continue;
      }
      const version = release.tag_name.slice(1);
      releases.push({
        version,
        channel: channelOf(version),
        publishedAt: release.published_at,
        page: release.html_url,
        assets: release.assets.map((a) => ({
          name: a.name,
          size: a.size,
          url: a.browser_download_url,
        })),
      });
    }
    if (batch.length < 100) break;
  }
  return releases.toSorted((a, b) => compareVersions(a.version, b.version));
}

/**
 * Lists the artifacts of the repository with that name, expired ones included.
 * @param repository - `owner/name`.
 * @param name - The name of the artifact.
 */
export async function listArtifacts(repository: string, name: string): Promise<ApiArtifact[]> {
  const artifacts: ApiArtifact[] = [];
  for (let page = 1; ; page += 1) {
    const response = await github(
      `/repos/${repository}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100&page=${page}`,
    );
    if (!response.ok) throw new Error(`Listing the artifacts failed: ${response.status}`);
    const batch = ((await response.json()) as { artifacts: ApiArtifact[] }).artifacts;
    artifacts.push(...batch);
    if (batch.length < 100) break;
  }
  return artifacts;
}

/**
 * Fetches an address and tries again when the connection breaks off, as the servers of GitHub
 * sometimes reset one; an answer with any status is returned as it is.
 * @param url - The address.
 * @param init - The options of the request.
 * @param waits - The pauses in ms before each further try.
 * @param fetcher - The fetch to use; the tests pass their own.
 */
export async function fetchAgainOnReset(
  url: string | URL,
  init: RequestInit = {},
  waits: readonly number[] = [5000, 15_000, 30_000],
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetcher(url, init);
    } catch (error) {
      const wait = waits[attempt];
      if (wait === undefined) throw error;
      console.log(`Fetching ${String(url)} failed (${String(error)}); trying again`);
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

/**
 * Downloads a file and fails on any status other than 200.
 * @param url - File URL; redirects are followed.
 */
export async function download(url: string): Promise<Buffer> {
  const response = await fetchAgainOnReset(url);
  if (!response.ok) throw new Error(`Downloading ${url} failed: ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}
