// Prints, one per line, the images and npm packages of a commit that the registries do not hold yet,
// and nothing when everything is published. Fails when a registry gives no clear answer.
// Run by the `plan` job of the CI, before any install: it uses nothing but Node.

/** Address of the registry of the images. */
const IMAGE_REGISTRY = "https://ghcr.io";

/** Address of the registry of the npm packages. */
const NPM_REGISTRY = "https://npm.pkg.github.com";

/** The images, by the end of their name: both are published, or the publication is not finished. */
const IMAGES = ["shepod-core", "shepod-agent"];

/** The npm packages, as publish-npm.sh names them. */
const NPM_PACKAGES = ["@jbwittner/shepod-common", "@jbwittner/shepod-agent"];

/** The kinds of image that a build for several platforms gives; without them, ghcr.io may answer 404. */
const IMAGE_INDEX_TYPES =
  "application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json";

/** HTTP status of what a registry does not hold. */
const HTTP_NOT_FOUND = 404;

/** What one commit publishes, and the login that lets the registries answer. */
export type Publication = {
  owner: string;
  imageTag: string;
  npmVersion: string;
  token: string;
};

/**
 * Lists by name what the registries do not hold yet; empty when everything is published.
 * Throws on any answer but "here it is" and "not found", which must never pass for either.
 */
export async function findUnpublished(
  publication: Publication,
  request: typeof fetch,
): Promise<string[]> {
  const { imageTag, npmVersion, token } = publication;
  const owner = publication.owner.toLowerCase();
  const unpublished: string[] = [];

  for (const image of IMAGES) {
    // ghcr.io wants a token of its own for each image, given in exchange for GitHub's.
    const tokenUrl = `${IMAGE_REGISTRY}/token?service=ghcr.io&scope=repository:${owner}/${image}:pull`;
    const login = Buffer.from(`${owner}:${token}`).toString("base64");
    const tokenResponse = await request(tokenUrl, { headers: { Authorization: `Basic ${login}` } });
    if (!tokenResponse.ok) {
      throw new Error(`${tokenUrl}: HTTP ${tokenResponse.status}`);
    }
    const { token: pullToken } = (await tokenResponse.json()) as { token?: string };
    if (pullToken === undefined) {
      throw new Error(`${tokenUrl}: no token in the answer`);
    }

    const response = await request(`${IMAGE_REGISTRY}/v2/${owner}/${image}/manifests/${imageTag}`, {
      method: "HEAD",
      headers: { Authorization: `Bearer ${pullToken}`, Accept: IMAGE_INDEX_TYPES },
    });
    if (isMissing(response, image)) {
      unpublished.push(`ghcr.io/${owner}/${image}:${imageTag}`);
    }
  }

  for (const name of NPM_PACKAGES) {
    const response = await request(`${NPM_REGISTRY}/${name.replace("/", "%2f")}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    let isPublished = false;
    if (!isMissing(response, name)) {
      const { versions } = (await response.json()) as { versions?: Record<string, unknown> };
      if (versions === undefined) {
        throw new Error(`${name}: no versions in the answer of the registry`);
      }
      isPublished = Object.hasOwn(versions, npmVersion);
    }
    if (!isPublished) {
      unpublished.push(`${name}@${npmVersion}`);
    }
  }

  return unpublished;
}

/** Says whether the registry does not hold this name; throws when its answer is an error. */
function isMissing(response: Response, name: string): boolean {
  const isNotFound = response.status === HTTP_NOT_FOUND;
  if (!response.ok && !isNotFound) {
    throw new Error(`${name}: HTTP ${response.status} from the registry`);
  }
  return isNotFound;
}

/** Reads a variable that the workflow must give; throws when it is missing or empty. */
function readVariable(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") {
    throw new Error(`${name} is not set`);
  }
  return value;
}

if (import.meta.main) {
  const unpublished = await findUnpublished(
    {
      owner: readVariable("GITHUB_REPOSITORY_OWNER"),
      imageTag: readVariable("IMAGE_TAG"),
      npmVersion: readVariable("NPM_VERSION"),
      token: readVariable("REGISTRY_TOKEN"),
    },
    fetch,
  );
  for (const name of unpublished) {
    console.log(name);
  }
}
