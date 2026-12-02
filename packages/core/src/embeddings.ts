import { normalize } from "./text";

/**
 * Anything that turns text into L2-normalised vectors.
 *
 * v1 ships `HashingNgramEmbedder` (zero download, microseconds, good at
 * spelling variants / abbreviations / shared stems across EN-FR-SW).
 * v2 plugs multilingual-e5-small (ONNX int8, ~118 MB) behind the same interface
 * via onnxruntime-react-native — see docs/RESEARCH.md §2.
 */
export interface Embedder {
  readonly id: string;
  readonly dim: number;
  embed(texts: string[]): Promise<Float32Array[]>;
}

/** FNV-1a 32-bit. */
function fnv1a(str: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function l2normalize(v: Float32Array): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i]! * v[i]!;
  const n = Math.sqrt(sum);
  if (n > 0) for (let i = 0; i < v.length; i++) v[i]! /= n;
  return v;
}

/** Dot product; equals cosine similarity for L2-normalised vectors. */
export function dot(a: Float32Array, b: Float32Array): number {
  let s = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i]! * b[i]!;
  return s;
}

/**
 * Feature-hashing embedder over character 2–4-grams + whole words.
 * Deterministic, offline, ~0 memory. Not "semantic" in the neural sense, but
 * strong for OCR noise, abbreviations and morphological variants.
 */
export class HashingNgramEmbedder implements Embedder {
  readonly id = "hash-ngram-v1";
  constructor(readonly dim = 256) {}

  embedSync(text: string): Float32Array {
    const v = new Float32Array(this.dim);
    const norm = normalize(text);
    if (!norm) return v;
    const add = (feature: string, weight: number) => {
      const h = fnv1a(feature);
      const idx = h % this.dim;
      const sign = (h >>> 31) === 0 ? 1 : -1;
      v[idx]! += sign * weight;
    };
    for (const word of norm.split(" ")) {
      add(`w:${word}`, 1.5);
      const padded = `<${word}>`;
      for (let n = 2; n <= 4; n++) {
        for (let i = 0; i + n <= padded.length; i++) add(`${n}:${padded.slice(i, i + n)}`, 1);
      }
    }
    return l2normalize(v);
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    return texts.map((t) => this.embedSync(t));
  }
}

export interface VectorHit<T> {
  id: string;
  score: number;
  payload: T;
}

/**
 * Brute-force cosine index. Research (docs/RESEARCH.md §2) shows this is fast
 * enough for scoped lists up to ~50k vectors on phones; swap for sqlite-vec beyond.
 */
export class VectorIndex<T> {
  private ids: string[] = [];
  private payloads: T[] = [];
  private data: Float32Array;
  private size = 0;

  constructor(readonly dim: number, initialCapacity = 64) {
    this.data = new Float32Array(dim * initialCapacity);
  }

  get length(): number {
    return this.size;
  }

  add(id: string, vector: Float32Array, payload: T): void {
    if (vector.length !== this.dim) throw new Error(`Expected dim ${this.dim}, got ${vector.length}`);
    if ((this.size + 1) * this.dim > this.data.length) {
      const next = new Float32Array(this.data.length * 2);
      next.set(this.data);
      this.data = next;
    }
    this.data.set(vector, this.size * this.dim);
    this.ids.push(id);
    this.payloads.push(payload);
    this.size++;
  }

  search(query: Float32Array, k = 10, filter?: (payload: T) => boolean): VectorHit<T>[] {
    const hits: VectorHit<T>[] = [];
    const d = this.dim;
    for (let row = 0; row < this.size; row++) {
      const payload = this.payloads[row]!;
      if (filter && !filter(payload)) continue;
      let s = 0;
      const off = row * d;
      for (let i = 0; i < d; i++) s += this.data[off + i]! * query[i]!;
      if (hits.length < k) {
        hits.push({ id: this.ids[row]!, score: s, payload });
        hits.sort((a, b) => b.score - a.score);
      } else if (s > hits[k - 1]!.score) {
        hits[k - 1] = { id: this.ids[row]!, score: s, payload };
        hits.sort((a, b) => b.score - a.score);
      }
    }
    return hits;
  }
}
