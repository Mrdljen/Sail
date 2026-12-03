import * as THREE from 'three';
import { GLTFLoader, type GLTFParser } from 'three/addons/loaders/GLTFLoader.js';

interface GlTFTextureDef {
  name?: string;
  source?: number;
  sampler?: number;
  extensions?: Record<string, { source?: number }>;
}

interface GlTFImageDef {
  name?: string;
  uri?: string;
  mimeType?: string;
  bufferView?: number;
}

interface GlTFSamplerDef {
  magFilter?: number;
  minFilter?: number;
  wrapS?: number;
  wrapT?: number;
}

interface GlTFJson {
  textures?: GlTFTextureDef[];
  images?: GlTFImageDef[];
  samplers?: GlTFSamplerDef[];
}

export interface DecodedImageResult {
  image: ImageBitmap | HTMLImageElement | HTMLCanvasElement;
  mimeType: string;
}

const WEBGL_MAG_FILTER_MAP: Record<number, THREE.MagnificationTextureFilter> = {
  9728: THREE.NearestFilter,
  9729: THREE.LinearFilter,
};

const WEBGL_MIN_FILTER_MAP: Record<number, THREE.MinificationTextureFilter> = {
  9728: THREE.NearestFilter,
  9729: THREE.LinearFilter,
  9984: THREE.NearestMipmapNearestFilter,
  9985: THREE.LinearMipmapNearestFilter,
  9986: THREE.NearestMipmapLinearFilter,
  9987: THREE.LinearMipmapLinearFilter,
};

const WEBGL_WRAP_MAP: Record<number, THREE.Wrapping> = {
  33071: THREE.ClampToEdgeWrapping,
  33648: THREE.MirroredRepeatWrapping,
  10497: THREE.RepeatWrapping,
};

export function mapGltfMagFilter(glFilter: number | undefined): THREE.MagnificationTextureFilter {
  if (glFilter !== undefined && glFilter in WEBGL_MAG_FILTER_MAP) {
    return WEBGL_MAG_FILTER_MAP[glFilter];
  }
  return THREE.LinearFilter;
}

export function mapGltfMinFilter(glFilter: number | undefined): THREE.MinificationTextureFilter {
  if (glFilter !== undefined && glFilter in WEBGL_MIN_FILTER_MAP) {
    return WEBGL_MIN_FILTER_MAP[glFilter];
  }
  return THREE.LinearMipmapLinearFilter;
}

export function mapGltfWrap(glWrap: number | undefined): THREE.Wrapping {
  if (glWrap !== undefined && glWrap in WEBGL_WRAP_MAP) {
    return WEBGL_WRAP_MAP[glWrap];
  }
  return THREE.RepeatWrapping;
}

export function resolveGltfResourceUrl(uri: string, basePath: string): string {
  if (!uri) return '';
  if (/^(https?:)?\/\//i.test(uri) || /^data:.*,.*$/i.test(uri) || /^blob:.*$/i.test(uri)) {
    return uri;
  }
  if (/^https?:\/\//i.test(basePath) && uri.startsWith('/')) {
    const origin = basePath.replace(/(^https?:\/\/[^/]+).*/i, '$1');
    return `${origin}${uri}`;
  }
  if (uri.startsWith('/')) return uri;
  return `${basePath}${uri}`;
}

export function sniffImageMimeType(bytes: Uint8Array, fallback?: string): string {
  if (bytes.length >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      return 'image/png';
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      return 'image/jpeg';
    }
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return 'image/webp';
    }
  }
  return fallback && fallback.startsWith('image/') ? fallback : 'image/png';
}

export function hasSupportedImageSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  const isWebp =
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50;
  return isPng || isJpeg || isWebp;
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    chunks.push(String.fromCharCode(...slice));
  }
  const binary = chunks.join('');
  const base64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  return `data:${mimeType};base64,${base64}`;
}

function loadHtmlImage(src: string, crossOrigin?: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (crossOrigin) img.crossOrigin = crossOrigin;
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Image decode failed for ${src.slice(0, 64)}`));
    img.src = src;
  });
}

function createFallbackCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 2;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#d8dee6';
    ctx.fillRect(0, 0, 2, 2);
  }
  return canvas;
}

async function decodeImageBytes(bytes: Uint8Array, mimeHint?: string): Promise<DecodedImageResult> {
  const mimeType = sniffImageMimeType(bytes, mimeHint);
  const ownedBytes = new Uint8Array(bytes.byteLength);
  ownedBytes.set(bytes);
  const blob = new Blob([ownedBytes], { type: mimeType });

  // Decode embedded/fetched textures directly in memory without creating blob: URLs
  // (avoids CSP connect-src/img-src blob: restrictions and ImageBitmap option bugs).
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob, {
        premultiplyAlpha: 'none',
        colorSpaceConversion: 'none',
      });
      return { image: bitmap, mimeType };
    } catch {
      try {
        const bitmap = await createImageBitmap(blob);
        return { image: bitmap, mimeType };
      } catch {
        // Fall through to HTMLImageElement data URL decoding.
      }
    }
  }

  const img = await loadHtmlImage(bytesToDataUrl(ownedBytes, mimeType));
  return { image: img, mimeType };
}

const externalSourceCache = new Map<string, Promise<DecodedImageResult>>();

function loadExternalImageCached(resolvedUrl: string, mimeHint?: string): Promise<DecodedImageResult> {
  const cached = externalSourceCache.get(resolvedUrl);
  if (cached) return cached;

  const promise = (async (): Promise<DecodedImageResult> => {
    if (resolvedUrl.startsWith('data:')) {
      const img = await loadHtmlImage(resolvedUrl);
      return { image: img, mimeType: mimeHint || 'image/png' };
    }

    try {
      const res = await fetch(resolvedUrl, { credentials: 'same-origin' });
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (hasSupportedImageSignature(bytes)) {
          return await decodeImageBytes(bytes, mimeHint);
        }
      }
    } catch {
      // Fall through to HTMLImageElement or fallback canvas.
    }

    try {
      const img = await loadHtmlImage(resolvedUrl, 'anonymous');
      return { image: img, mimeType: mimeHint || 'image/png' };
    } catch {
      return { image: createFallbackCanvas(), mimeType: 'image/png' };
    }
  })();

  externalSourceCache.set(resolvedUrl, promise);
  return promise;
}

/**
 * Creates a GLTFLoader whose texture plugin decodes embedded bufferView images
 * directly in memory (zero blob: URLs, zero fetch(blob:)) and caches external
 * relative textures with multi-stage fallback.
 */
export function createResilientGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();

  loader.register((parser: GLTFParser) => {
    const json = parser.json as GlTFJson;
    const sourceCache = new Map<number, Promise<THREE.Texture>>();
    const textureCache = new Map<string, Promise<THREE.Texture>>();

    const loadSource = (sourceIndex: number): Promise<THREE.Texture> => {
      const cachedSource = sourceCache.get(sourceIndex);
      if (cachedSource) {
        return cachedSource.then((tex) => tex.clone());
      }

      const sourceDef = json.images?.[sourceIndex];
      if (!sourceDef) {
        return Promise.reject(new Error(`Missing glTF image ${sourceIndex}`));
      }

      const promise = (async () => {
        let decoded: DecodedImageResult;

        if (sourceDef.bufferView !== undefined) {
          const bufferView = (await parser.getDependency('bufferView', sourceDef.bufferView)) as ArrayBuffer;
          decoded = await decodeImageBytes(new Uint8Array(bufferView), sourceDef.mimeType);
        } else if (sourceDef.uri) {
          const resolvedUrl = resolveGltfResourceUrl(sourceDef.uri, parser.options.path || '');
          decoded = await loadExternalImageCached(resolvedUrl, sourceDef.mimeType);
        } else {
          decoded = { image: createFallbackCanvas(), mimeType: 'image/png' };
        }

        const texture = new THREE.Texture(decoded.image);
        texture.flipY = false;
        texture.needsUpdate = true;
        texture.userData.mimeType = decoded.mimeType;
        return texture;
      })();

      sourceCache.set(sourceIndex, promise);
      return promise;
    };

    return {
      name: 'RESILIENT_TEXTURE_LOADER',
      loadTexture(textureIndex: number): Promise<THREE.Texture> | null {
        const textureDef = json.textures?.[textureIndex];
        if (!textureDef) return null;

        // Defer compressed KTX2 textures to GLTFLoader's built-in KTX2 handler if present.
        if (textureDef.extensions?.KHR_texture_basisu) {
          return null;
        }

        const sourceIndex =
          textureDef.source ??
          textureDef.extensions?.EXT_texture_webp?.source ??
          textureDef.extensions?.EXT_texture_avif?.source;
        if (sourceIndex === undefined) return null;

        const sourceDef = json.images?.[sourceIndex];
        if (!sourceDef) return null;

        const cacheKey = `${sourceDef.uri ?? sourceDef.bufferView ?? sourceIndex}:${textureDef.sampler ?? 'default'}`;
        const cachedTex = textureCache.get(cacheKey);
        if (cachedTex) return cachedTex;

        const promise = loadSource(sourceIndex)
          .then((texture) => {
            texture.flipY = false;
            texture.name = textureDef.name || sourceDef.name || '';
            if (
              texture.name === '' &&
              typeof sourceDef.uri === 'string' &&
              !sourceDef.uri.startsWith('data:image/')
            ) {
              texture.name = sourceDef.uri;
            }

            const sampler =
              textureDef.sampler !== undefined ? json.samplers?.[textureDef.sampler] ?? {} : {};
            texture.magFilter = mapGltfMagFilter(sampler.magFilter);
            texture.minFilter = mapGltfMinFilter(sampler.minFilter);
            texture.wrapS = mapGltfWrap(sampler.wrapS);
            texture.wrapT = mapGltfWrap(sampler.wrapT);
            texture.generateMipmaps =
              texture.minFilter !== THREE.NearestFilter && texture.minFilter !== THREE.LinearFilter;

            parser.associations.set(texture, { textures: textureIndex });
            return texture;
          })
          .catch(() => {
            const fallback = new THREE.Texture(createFallbackCanvas());
            fallback.flipY = false;
            fallback.needsUpdate = true;
            return fallback;
          });

        textureCache.set(cacheKey, promise);
        return promise;
      },
    };
  });

  return loader;
}
