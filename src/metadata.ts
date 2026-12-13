type MetadataFields = {
  name: string;
  symbol: string;
  description: string;
  website: string;
  twitter: string;
};

const API = "";

async function readResponse(response: Response) {
  const body = await response.json();

  if (!response.ok) {
    throw new Error(body.error || response.statusText);
  }

  return body;
}

export async function uploadLogoImage(file: File): Promise<string> {
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("Logo must be 2 MB or smaller.");
  }

  if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
    throw new Error("Unsupported logo format. Use PNG, JPG, WebP or GIF.");
  }

  const image = await fetch(`${API}/api/metadata/image`, {
    method: "POST",
    headers: { "content-type": file.type },
    body: file
  }).then(readResponse);

  if (typeof image.uri !== "string" || !image.uri) {
    throw new Error("Logo upload returned no URI.");
  }

  return image.uri;
}

export async function uploadMetadataJson(
  fields: MetadataFields,
  imageUri: string
): Promise<string> {
  const { name, symbol, description, website, twitter } = fields;

  const metadata = await fetch(`${API}/api/metadata`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name,
      symbol,
      description,
      image: imageUri,
      ...(website ? { website } : {}),
      ...(twitter ? { twitter } : {})
    })
  }).then(readResponse);

  if (typeof metadata.uri !== "string" || !metadata.uri) {
    throw new Error("Metadata upload returned no URI.");
  }

  return metadata.uri;
}
